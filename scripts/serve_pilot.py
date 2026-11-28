"""Loopback-only development server. Dataset is served locally, never copied into docs/."""
import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'assets/nfb-roses/colmap'
PREFIX = '/clean-gs/'


class Handler(SimpleHTTPRequestHandler):
    def send_json(self, value):
        body = json.dumps(value).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == '/':
            self.send_response(302)
            self.send_header('Location', PREFIX)
            self.end_headers()
            return
        if not path.startswith(PREFIX):
            return self.send_error(404)
        relative = path[len(PREFIX):]
        if relative == 'pilot-manifest.json':
            if not (DATA / 'sparse/0/images.bin').is_file():
                return self.send_error(404, 'Roses dataset is missing')
            return self.send_json({
                'name': 'Roses', 'images': 'pilot/sparse/0/images.bin',
                'cameras': 'pilot/sparse/0/cameras.bin',
                'ply': 'pilot-gaussians.ply', 'alignment': 'pilot-alignment.json',
                'masks': {p.stem: 'pilot/masks/' + p.name for p in sorted((DATA / 'masks').glob('*.png'))},
                'photos': {p.stem: 'pilot/images/' + p.name for p in sorted((DATA / 'images').glob('*.png'))},
            })
        if relative == 'pilot-reference.json':
            target = ROOT / 'build/pilot/reference.json'
            if not target.is_file():
                return self.send_error(404, 'Run scripts/prepare_pilot.py first')
            return self.send_json(json.loads(target.read_text()))
        special = {
            'pilot-gaussians.ply': ROOT / 'assets/nfb-roses/3dgs/Rose-Orig.ply',
            'pilot-alignment.json': ROOT / 'build/cleanup/alignment.json',
            'cleanup-reference.json': ROOT / 'build/cleanup/reference.json',
            'cleanup-keep.bin': ROOT / 'build/cleanup/keep.bin',
        }
        if relative in special:
            target = special[relative]
            if not target.is_file():
                return self.send_error(404, 'Run scripts/prepare_cleanup.py first')
            self.path = '/' + str(target.relative_to(ROOT))
            return super().do_GET()
        if relative.startswith('pilot/'):
            root = DATA
            relative = relative[len('pilot/'):]
            allowed = relative in ('sparse/0/images.bin', 'sparse/0/cameras.bin') or (
                relative.startswith(('masks/', 'images/')) and relative.endswith('.png'))
            if not allowed:
                return self.send_error(404)
        else:
            root = ROOT / 'docs'
            relative = relative or 'index.html'
            if not relative.endswith(('.html', '.css', '.mjs', '.woff2', '.txt', '.bib')):
                return self.send_error(404)
        target = (root / relative).resolve()
        if not target.is_relative_to(root.resolve()) or not target.is_file():
            return self.send_error(404)
        self.path = '/' + str(target.relative_to(ROOT))
        return super().do_GET()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8770)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), partial(Handler, directory=str(ROOT)))
    print(f'Local preview: http://127.0.0.1:{args.port}{PREFIX}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
