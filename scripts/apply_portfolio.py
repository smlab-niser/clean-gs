"""Apply only the additive CleanGS project entry and original schematic thumbnail locally."""
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
SITE=ROOT.parents[1]/'W-OK-E.github.io'
SOURCE=ROOT/'integration/portfolio'


def main():
    files=[Path('_projects/13_clean_gs.md'),Path('assets/img/clean-gs.svg')]
    existing=[p for p in (SITE/'_projects').glob('*.md') if p.name!='13_clean_gs.md' and ('/clean-gs/' in p.read_text() or 'title: CleanGS' in p.read_text())]
    if existing:raise RuntimeError(f'Existing CleanGS project found; refusing duplication: {existing}')
    for rel in files:
        target=SITE/rel
        if target.exists() and target.read_bytes()!=(SOURCE/rel).read_bytes():raise RuntimeError(f'Refusing to overwrite existing user content: {target}')
    for rel in files:
        target=SITE/rel;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((SOURCE/rel).read_bytes());print(target)


if __name__=='__main__':main()
