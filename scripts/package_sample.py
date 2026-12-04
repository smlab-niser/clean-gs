"""Build the minimal roses Release asset locally; never uploads or commits data."""
import argparse
import hashlib
import json
import re
import shutil
import zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]


def digest(path):
    sha=hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1024*1024),b''):sha.update(block)
    return sha.hexdigest()


def package(output,tag):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*',tag):raise ValueError('Use a simple release tag, e.g. roses-demo-v1.')
    output=output.resolve()
    if not output.is_relative_to(ROOT/'build'):raise ValueError('Output must be inside ignored build/.')
    asset=f'{tag}.zip';archive=output/asset
    if archive.exists():raise FileExistsError('Archive exists; choose a fresh --output directory or a new --tag.')
    scene=ROOT/'assets/nfb-roses/colmap';alignment=ROOT/'build/cleanup/alignment.json'
    if not alignment.is_file():raise FileNotFoundError('Run python3 scripts/prepare_cleanup.py first to create the calibration.')
    masks=sorted((scene/'masks').glob('*.png'))
    if len(masks)<3:raise ValueError('At least three masks are required.')
    for path in masks:
        if not re.fullmatch(r'[A-Za-z0-9_.-]+\.png',path.name):raise ValueError('Unexpected mask filename.')
    sources={
        'pilot-gaussians.ply':ROOT/'assets/nfb-roses/3dgs/Rose-Orig.ply',
        'pilot/sparse/0/images.bin':scene/'sparse/0/images.bin',
        'pilot/sparse/0/cameras.bin':scene/'sparse/0/cameras.bin',
        'pilot-alignment.json':alignment,
        **{f'pilot/masks/{p.name}':p for p in masks},
    }
    for p in sources.values():
        if not p.is_file() or p.is_symlink():raise ValueError(f'Missing or invalid sample input: {p}')
    manifest={'name':'Roses','images':'pilot/sparse/0/images.bin','cameras':'pilot/sparse/0/cameras.bin',
              'ply':'pilot-gaussians.ply','alignment':'pilot-alignment.json',
              'masks':{p.stem:f'pilot/masks/{p.name}' for p in masks},'photos':{},'selectionReference':False}
    attribution=('Roses sample for CleanGS browser demonstration.\n\n'
                 'Capture data: Nerfbusters, Frederik Warburg, Ethan Weber, Matthew Tancik, '
                 'Aleksander Holynski and Angjoo Kanazawa (2023).\n'
                 'https://arxiv.org/abs/2304.10532\n\n'
                 + (ROOT/'assets/nfb-citation.md').read_text()+'\n\n'
                 'Cleanup method: CleanGS, Jyotirmaya Shivottam, Om Kumar and Subhankar Mishra.\n'
                 'This citation notice does not substitute for dataset redistribution terms.\n')
    generated={'pilot-manifest.json':(json.dumps(manifest,indent=2)+'\n').encode(),'sample-attribution.txt':attribution.encode()}
    inventory={'schema':1,'sample':'roses','files':[]}
    for name,path in sources.items():inventory['files'].append({'path':name,'bytes':path.stat().st_size,'sha256':digest(path)})
    for name,body in generated.items():inventory['files'].append({'path':name,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()})
    generated['sample-files.json']=(json.dumps(inventory,indent=2)+'\n').encode()
    output.mkdir(parents=True,exist_ok=True)
    # Fixed ZIP metadata keeps repeat builds deterministic for identical inputs.
    with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as z:
        for name in sorted(set(sources)|set(generated)):
            info=zipfile.ZipInfo(name,date_time=(2026,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o100644<<16
            with z.open(info,'w',force_zip64=True) as dest:
                if name in generated:dest.write(generated[name])
                else:
                    with sources[name].open('rb') as src:shutil.copyfileobj(src,dest,1024*1024)
    checksum=digest(archive)
    (output/'SHA256SUMS').write_text(f'{checksum}  {asset}\n')
    config={'schema':1,'release_tag':tag,'asset':asset,'sha256':checksum,'sample':'roses'}
    (ROOT/'integration/roses-release.json').write_text(json.dumps(config,indent=2)+'\n')
    report={'archive':str(archive),'sha256':checksum,'compressed_bytes':archive.stat().st_size,
            'uncompressed_bytes':sum(p.stat().st_size for p in sources.values())+sum(map(len,generated.values())),
            'files':len(sources)+len(generated),'masks':len(masks),'photographs':0,'points3D_files':0}
    (output/'package-report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2))


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',type=Path,default=ROOT/'build/roses-release');p.add_argument('--tag',default='roses-demo-v1');args=p.parse_args();package(args.output,args.tag)
