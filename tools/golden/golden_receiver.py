"""Receive golden payloads from js/electrisim/dev/goldenPayloads.js and save them.

    python golden_receiver.py [port]     (default 5599)

POST /<set>/<name> saves the body as payloads/<set>/<name>.json next to this script.
GET /specs/<file>.drawio serves electrisim/specs/<file> (the reference diagrams the frontend
server does not serve).
"""
import http.server, os, sys, urllib.parse

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'payloads')
SPECS = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'specs'))


class Handler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')

    def do_OPTIONS(self):
        self.send_response(200); self._cors(); self.end_headers()

    def do_GET(self):
        name = urllib.parse.unquote(self.path.split('?')[0])
        if not name.startswith('/specs/') or not name.endswith('.drawio') or '..' in name or name.count('/') != 2:
            self.send_response(404); self._cors(); self.end_headers(); return
        path = os.path.join(SPECS, name[len('/specs/'):])
        if not os.path.isfile(path):
            self.send_response(404); self._cors(); self.end_headers(); return
        with open(path, 'rb') as f:
            data = f.read()
        self.send_response(200); self._cors()
        self.send_header('Content-Type', 'application/xml'); self.end_headers(); self.wfile.write(data)

    def do_POST(self):
        parts = [urllib.parse.unquote(p) for p in self.path.strip('/').split('/')]
        if len(parts) != 2 or any(not p or '..' in p or os.sep in p for p in parts):
            self.send_response(400); self._cors(); self.end_headers(); return
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        folder = os.path.join(ROOT, parts[0])
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, parts[1] + '.json'), 'wb') as f:
            f.write(body)
        self.send_response(200); self._cors(); self.end_headers(); self.wfile.write(b'ok')

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5599
    print(f'golden receiver on http://127.0.0.1:{port}, saving under {ROOT}', flush=True)
    http.server.HTTPServer(('127.0.0.1', port), Handler).serve_forever()
