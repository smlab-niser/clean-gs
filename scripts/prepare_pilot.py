"""Generate an ignored CPU oracle from the unchanged released selector. No CUDA required."""
from pathlib import Path
import hashlib
import json
import sys
import time
from itertools import combinations

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
import numpy as np
from cleangs import select_views as s


def prepare():
    started = time.perf_counter()
    scene = ROOT / 'assets/nfb-roses/colmap'
    images_path = scene / 'sparse/0/images.bin'
    images = s.read_images_binary([str(images_path)])
    coverage = s.score_coverage(str(scene / 'masks'))
    views = s.build_view_data(images, str(scene / 'masks'), coverage,
                              .02, .60, .30, .15, 1, .03, .90, str(scene / 'images'))
    front_masks = s.mask_level_pareto(views)
    pool = views
    if 3 <= len(front_masks) < len(views):
        pool = {n: v for n, v in views.items() if n in front_masks}
    names = list(pool)
    if len(names) > 60:
        names = sorted(names, key=lambda n: pool[n]['a'], reverse=True)[:60]
    if len(names) < 3:
        raise ValueError('Not enough eligible views.')
    subsets = list(combinations(names, 3))
    if len(subsets) > 5000:
        raise ValueError('Pilot oracle limited to 5,000 triples.')
    raw = np.array([[s.subset_coverage(t, views), s.subset_baseline(t, views),
                     s.subset_overlap(t, views), s.subset_angle_diversity(t, views)] for t in subsets])
    normalized = np.column_stack([s._normalize(raw[:, j]) for j in range(4)])
    front = s.pareto_front(subsets, normalized)
    weights = np.array([.45, .30, .15, .10])
    chosen, _ = s.scalarization_knee(front, normalized, weights / weights.sum())
    elapsed = time.perf_counter() - started
    reference = {
        'registered': len(images), 'eligible': len(views), 'pool': names,
        'subsets': subsets, 'raw': raw.tolist(), 'normalized': normalized.tolist(),
        'front': front, 'chosen': chosen, 'selected': subsets[chosen], 'weights': weights.tolist(),
        'views': [dict(name=n, a=v['a'], coverage=v['a_raw'], touch=v['num_touched_sides'],
                       margin=v['bbox_margin_norm'], boxW=v['bbox_w_frac'], boxH=v['bbox_h_frac'],
                       centre=v['centre'].tolist(), direction=v['viewing_dir'].tolist(),
                       pointIds=[str(x) for x in sorted(v['pt3d_mask'])], eligible=True) for n,v in views.items()],
        'provenance': {'images_sha256': hashlib.sha256(images_path.read_bytes()).hexdigest(),
                       'selector_sha256': hashlib.sha256(Path(s.__file__).read_bytes()).hexdigest(),
                       'scope': 'All supplied masks; no train/evaluation split applied. Not a held-out evaluation.',
                       'cpu_seconds': elapsed},
    }
    target = ROOT / 'build/pilot/reference.json'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(reference, indent=2) + '\n')
    print(json.dumps({'registered':len(images), 'eligible':len(views), 'pool':len(names),
                      'triples':len(subsets), 'front':len(front), 'selected':subsets[chosen],
                      'cpu_seconds':round(elapsed, 3), 'reference':str(target)}, indent=2))
    return reference


if __name__ == '__main__':
    prepare()
