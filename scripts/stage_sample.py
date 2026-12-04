"""Verify a pinned Release ZIP and add only its minimal sample to the static website."""
import argparse
import hashlib
import json
import re
import stat
import zipfile
from pathlib import Path,PurePosixPath

ROOT=Path(__file__).resolve().parents[1]
FIXED={'pilot-manifest.json','pilot-gaussians.ply','pilot-alignment.json','pilot/sparse/0/images.bin',
       'pilot/sparse/0/cameras.bin','sample-attribution.txt','sample-files.json'}


def stage(archive,site,config_path):
    site=site.resolve()
    if not site.is_relative_to(ROOT/'build') or not (site/'index.html').is_file():raise ValueError('Stage the application into a build/ directory first.')
    config=json.loads(config_path.read_text())
    if config.get('schema')!=1 or config.get('sample')!='roses' or not re.fullmatch(r'[0-9a-f]{64}',config.get('sha256','')):raise ValueError('Invalid sample config.')
    if archive.name!=config.get('asset'):raise ValueError('Archive filename does not match config.')
    sha=hashlib.sha256()
    with archive.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):sha.update(block)
    if sha.hexdigest()!=config['sha256']:raise ValueError('Release archive SHA-256 mismatch; refusing to stage.')
    with zipfile.ZipFile(archive) as z:
        members=z.infolist();names=[m.filename for m in members]
        if len(names)!=len(set(names)) or len(names)>10000 or sum(m.file_size for m in members)>150*1024*1024:raise ValueError('Duplicate files or oversized sample archive.')
        if not FIXED.issubset(names):raise ValueError('Required sample files are missing.')
        for m in members:
            name=m.filename;p=PurePosixPath(name)
            if p.is_absolute() or '..' in p.parts or '\\' in name or p.as_posix()!=name or stat.S_ISLNK(m.external_attr>>16):raise ValueError('Unsafe archive path or symlink.')
            if name not in FIXED and not re.fullmatch(r'pilot/masks/[A-Za-z0-9_.-]+\.png',name):raise ValueError(f'Unexpected sample file: {name}')
            target=(site/name).resolve()
            if not target.is_relative_to(site) or target.exists():raise ValueError('Refusing path escape or existing destination file.')
        if z.getinfo('sample-files.json').file_size>2*1024*1024:raise ValueError('Oversized inventory.')
        inventory=json.loads(z.read('sample-files.json'))
        if inventory.get('schema')!=1 or inventory.get('sample')!='roses':raise ValueError('Invalid inventory.')
        entries=inventory['files'];paths=[x['path'] for x in entries]
        if len(paths)!=len(set(paths)) or set(paths)!=(set(names)-{'sample-files.json'}):raise ValueError('Inventory membership mismatch.')
        # Verify every payload before writing any of it into the deployment artifact.
        for entry in entries:
            info=z.getinfo(entry['path']);h=hashlib.sha256()
            if info.file_size!=entry['bytes']:raise ValueError('Inventory size mismatch.')
            with z.open(info) as f:
                for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
            if h.hexdigest()!=entry['sha256']:raise ValueError('Inventory file checksum mismatch.')
        manifest=json.loads(z.read('pilot-manifest.json'))
        for key,path in [('images','pilot/sparse/0/images.bin'),('cameras','pilot/sparse/0/cameras.bin'),('ply','pilot-gaussians.ply'),('alignment','pilot-alignment.json')]:
            if manifest.get(key)!=path:raise ValueError('Unexpected manifest input path.')
        masks=manifest.get('masks',{})
        if len(masks)<3 or manifest.get('photos')!={}:raise ValueError('Minimal sample must have masks and no photographs.')
        if set(masks.values())!={name for name in names if name.startswith('pilot/masks/')}:raise ValueError('Manifest mask membership mismatch.')
        if any(Path(path).stem!=stem for stem,path in masks.items()):raise ValueError('Manifest mask stem mismatch.')
        for m in members:
            target=site/m.filename;target.parent.mkdir(parents=True,exist_ok=True)
            with z.open(m) as src,target.open('wb') as dest:
                for block in iter(lambda:src.read(1024*1024),b''):dest.write(block)
    print(f'Verified and staged {len(names)} sample files with {len(masks)} masks; no photographs or SfM point cloud.')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--archive',type=Path,required=True);p.add_argument('--site',type=Path,required=True);p.add_argument('--config',type=Path,default=ROOT/'integration/roses-release.json');a=p.parse_args();stage(a.archive,a.site,a.config)
