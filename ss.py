#!/usr/bin/env python3
# Portable local launcher for the Silksong WebGL port.
# Put this file INSIDE the game folder (next to local.html / Build / StreamingAssets)
# and just run:  python run_game.py
# It serves the current folder on port 8250 and decompresses the gzip *.unityweb
# Build files on the fly (no Content-Encoding header games), then you open
#   http://127.0.0.1:8250/local.html
import http.server, socketserver, os, sys, webbrowser, subprocess

# ROOT = the folder this script lives in (so it works wherever you copy it).
ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8250

def ctype_for(path):
    if path.endswith(".wasm.unityweb"):  return "application/wasm"
    if path.endswith(".js.unityweb"):    return "application/javascript"
    if path.endswith(".data.unityweb"):  return "application/octet-stream"
    if path.endswith(".js"):             return "application/javascript"
    if path.endswith(".html"):           return "text/html; charset=utf-8"
    if path.endswith(".css"):            return "text/css"
    if path.endswith(".json"):           return "application/json"
    return "application/octet-stream"

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  self._serve(False)
    def do_HEAD(self): self._serve(True)
    def _serve(self, head):
        path = self.path.split("?")[0]
        if path in ("/", ""):
            path = "/local.html"
        fs = os.path.normpath(os.path.join(ROOT, path.lstrip("/")))
        if not fs.startswith(ROOT) or not os.path.isfile(fs):
            self.send_error(404, "File not found"); return
        try:
            with open(fs, "rb") as f:
                data = f.read()
        except OSError:
            self.send_error(404, "File not found"); return
        # .unityweb are gzip; serve the raw gzip bytes with NO Content-Encoding so
        # Unity's loader detects the gzip magic and JS-decompresses it itself.
        self.send_response(200)
        self.send_header("Content-Type", ctype_for(path))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if not head:
            self.wfile.write(data)
    def log_message(self, fmt, *args):
        msg = fmt % args
        # quiet the per-bundle 200s; surface errors and non-bundle requests
        if " 200 " not in msg or ".bundle" not in self.path:
            sys.stderr.write("%s\n" % msg)

socketserver.ThreadingTCPServer.allow_reuse_address = True
class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True

url = f"http://127.0.0.1:{PORT}/local.html"
with Server(("127.0.0.1", PORT), H) as httpd:
    print(f"Serving {ROOT}")
    print(f"Open: {url}")
    print("Use a WebGPU browser (Chrome/Edge). Ctrl+C to stop.")
    try:
        webbrowser.open(url)
    except Exception:
        pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping; running: subst D: /d")
        try:
            subprocess.run(["subst", "D:", "/d"], shell=True)
        except Exception as e:
            print(f"subst D: /d failed: {e}")
