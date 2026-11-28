"""Integrity/path checks for release staging; tiny synthetic files, no dataset needed."""
from pathlib import Path
import hashlib
import json
import sys
import tempfile
import unittest
import zipfile

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from stage_sample import stage


class SampleArchiveTests(unittest.TestCase):
    def setUp(self):
        (ROOT/'build').mkdir(exist_ok=True)
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'build');self.root=Path(self.temp.name)
        self.site=self.root/'site';self.site.mkdir();(self.site/'index.html').write_text('application')
        self.archive=self.root/'sample.zip';self.config=self.root/'config.json'
        self.files={name:b'data' for name in ['pilot-gaussians.ply','pilot-alignment.json','pilot/sparse/0/images.bin','pilot/sparse/0/cameras.bin','sample-attribution.txt']}
        masks={f'frame_{i}':f'pilot/masks/frame_{i}.png' for i in range(3)}
        self.files.update({name:b'mask' for name in masks.values()})
        self.files['pilot-manifest.json']=json.dumps({'images':'pilot/sparse/0/images.bin','cameras':'pilot/sparse/0/cameras.bin','ply':'pilot-gaussians.ply','alignment':'pilot-alignment.json','masks':masks,'photos':{}}).encode()

    def tearDown(self):self.temp.cleanup()

    def write(self,extra=None,bad_inventory=False):
        payload={**self.files,**(extra or {})}
        inventory={'schema':1,'sample':'roses','files':[{'path':n,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()} for n,b in payload.items()]}
        if bad_inventory:inventory['files'][0]['sha256']='0'*64
        payload['sample-files.json']=json.dumps(inventory).encode()
        with zipfile.ZipFile(self.archive,'w') as z:
            for n,b in payload.items():z.writestr(n,b)
        self.config.write_text(json.dumps({'schema':1,'sample':'roses','asset':'sample.zip','sha256':hashlib.sha256(self.archive.read_bytes()).hexdigest()}))

    def test_valid_minimal_sample(self):
        self.write();stage(self.archive,self.site,self.config)
        self.assertEqual((self.site/'pilot-gaussians.ply').read_bytes(),b'data')

    def test_archive_checksum_before_extraction(self):
        self.write();self.archive.write_bytes(self.archive.read_bytes()+b'changed')
        with self.assertRaisesRegex(ValueError,'SHA-256 mismatch'):stage(self.archive,self.site,self.config)
        self.assertFalse((self.site/'pilot-manifest.json').exists())

    def test_path_traversal_before_extraction(self):
        self.write({'../escape.txt':b'escape'})
        with self.assertRaisesRegex(ValueError,'Unsafe archive'):stage(self.archive,self.site,self.config)
        self.assertFalse((self.root/'escape.txt').exists())

    def test_unrequested_photographs_rejected(self):
        self.write({'pilot/images/frame.png':b'photo'})
        with self.assertRaisesRegex(ValueError,'Unexpected sample file'):stage(self.archive,self.site,self.config)

    def test_payload_checksum_before_extraction(self):
        self.write(bad_inventory=True)
        with self.assertRaisesRegex(ValueError,'file checksum mismatch'):stage(self.archive,self.site,self.config)
        self.assertFalse((self.site/'pilot-gaussians.ply').exists())

    def test_no_overwrite(self):
        self.write();target=self.site/'pilot-gaussians.ply';target.write_text('existing')
        with self.assertRaisesRegex(ValueError,'existing destination'):stage(self.archive,self.site,self.config)
        self.assertEqual(target.read_text(),'existing')


if __name__=='__main__':unittest.main()
