# Local portfolio integration

`portfolio/` contains only a new research-category project entry and an original
SVG schematic thumbnail. No sample scene/image data is included. The project
page credits all three authors and links to the paper, code and proposed demo
URL `https://w-ok-e.github.io/clean-gs/`.

`python3 scripts/apply_portfolio.py` applies the two files to the sibling
portfolio checkout and refuses conflicting user edits or duplicate entries.
It does not commit, push or publish anything. Existing navigation and project
templates remain unchanged. The project page has its own Open demo link and
does not require a new navbar entry. The demo URL becomes usable publicly only
after the separate CleanGS Pages publication is approved and configured.

The research page in `docs/` takes structural inspiration from the local
Nerfies research page: paper identity/authors, resource links, interactive
results, method and citation. No Nerfies code, media, authors, analytics or
remote font dependencies were copied.
