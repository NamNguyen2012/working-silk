# gate_server.py - minimal IP + cookie gate for F1 static hosting
# Env:
#   GATE_TOKEN        - secret for /unlock?token=... to issue cookie (required to enable gate)
#   GATE_COOKIE_NAME  - cookie name (default: __gate)
#   GATE_COOKIE_VALUE - cookie value to require (default: derived from GATE_TOKEN if not set)
#   ALLOWED_IPS       - comma-separated IPs or CIDRs (e.g. "1.2.3.4,5.6.7.0/24"). Empty = allow any IP after cookie.
#   PORT              - listen port (default: 8000, App Service sets PORT or WEBSITES_PORT)
#   GATE_HEALTH_PATH  - path exempt from gate (default: /healthz) for Azure probes
import os, http.server, urllib.parse, ipaddress, secrets, pathlib

PORT = int(os.environ.get("PORT") or os.environ.get("WEBSITES_PORT") or "8000")
GATE_TOKEN = os.environ.get("GATE_TOKEN", "")
GATE_COOKIE_NAME = os.environ.get("GATE_COOKIE_NAME", "__gate")
GATE_COOKIE_VALUE = os.environ.get("GATE_COOKIE_VALUE", GATE_TOKEN[:32] if GATE_TOKEN else "")
ALLOWED_RAW = os.environ.get("ALLOWED_IPS", "").strip()
HEALTH_PATH = os.environ.get("GATE_HEALTH_PATH", "/healthz")
ROOT = pathlib.Path(__file__).parent.resolve()

def parse_allowed(raw: str):
    nets = []
    ips = set()
    for part in [p.strip() for p in raw.split(",") if p.strip()]:
        try:
            if "/" in part:
                nets.append(ipaddress.ip_network(part, strict=False))
            else:
                ips.add(ipaddress.ip_address(part))
        except ValueError as e:
            print(f"[gate] warn: skip invalid ALLOWED_IPS entry {part!r}: {e}")
    return ips, nets

ALLOWED_IPS, ALLOWED_NETS = parse_allowed(ALLOWED_RAW)
GATE_ENABLED = bool(GATE_TOKEN and GATE_COOKIE_VALUE)
GATE_POLICY = os.environ.get("GATE_POLICY", "either").strip().lower() # 'either' or 'both'

def ip_allowed(ip_str: str) -> bool:
    if not ALLOWED_RAW:
        return True
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    if ip in ALLOWED_IPS:
        return True
    return any(ip in n for n in ALLOWED_NETS)

def has_valid_cookie(cookie_header: str) -> bool:
    if not GATE_ENABLED:
        return True
    # exact match on name=value (tolerate other cookies around it)
    needle = f"{GATE_COOKIE_NAME}={GATE_COOKIE_VALUE}"
    # split on ; and strip
    for part in cookie_header.split(";"):
        if part.strip() == needle:
            return True
    # also accept if needle appears as substring bounded by ; or start/end (covers no-space case)
    return needle in cookie_header.split(";")  # fallback already covered

class GateHandler(http.server.SimpleHTTPRequestHandler):
    server_version = ""
    sys_version = ""
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript",
        ".mjs": "application/javascript",
        ".json": "application/json",
        ".css": "text/css",
        ".html": "text/html; charset=utf-8",
        ".ico": "image/x-icon",
        ".unityweb": "application/octet-stream",
        ".wasm": "application/wasm",
        ".webm": "video/webm",
    }

    def __init__(self, *a, **kw):
        self._should_set_cookie = False
        super().__init__(*a, directory=str(ROOT), **kw)

    def end_headers(self):
        clean_path = self.path.split("?")[0]
        if clean_path in ("/sw.js", "sw.js") or clean_path.endswith("/sw.js"):
            self.send_header("Service-Worker-Allowed", "/")
        if getattr(self, "_should_set_cookie", False):
            self.send_header("Set-Cookie", f"{GATE_COOKIE_NAME}={GATE_COOKIE_VALUE}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax")
        super().end_headers()

    def log_message(self, fmt, *args):
        # quieter + include gate decision
        print(f"[gate] {self.client_address[0]} \"{self.requestline}\" -> {fmt % args}")

    def _client_ip(self) -> str:
        raw = self.headers.get("X-Client-IP", "").strip()
        if not raw:
            raw = self.headers.get("X-Forwarded-For", "").strip()
        if raw:
            part = raw.split(",")[0].strip()
            # Strip IPv4 port (e.g. 1.2.3.4:5678)
            if ":" in part and not part.startswith("[") and part.count(":") == 1:
                part = part.split(":")[0].strip()
            # Strip IPv6 port (e.g. [2001:db8::1]:5678)
            elif part.startswith("[") and "]" in part:
                part = part[1:part.index("]")]
            return part
        return self.client_address[0]

    # Azure-style 404 - hides the gate behind a stock App Service error
    # Load from 404.html so it can be reused on other sites; fallback to inline
    # if the file is missing (e.g. stripped deploy). Same layout/position as before.
    try:
        AZURE_404 = (ROOT / "404.html").read_bytes()
    except Exception:
        AZURE_404 = (
            b"<!doctype html><html><head><meta charset='utf-8'>"
            b"<meta name='viewport' content='width=device-width,initial-scale=1'>"
            b"<title>404 Web Site not found.</title>"
            b"<style>html,body{margin:0;padding:0;background:#0098c9;color:#fff;"
            b"font-family:'Segoe UI',Segoe,Tahoma,Arial,sans-serif}"
            b".wrap{max-width:760px;margin:92px 0 0 19%;padding:0 24px}"
            b"h1{font-size:48px;font-weight:300;margin:0 0 32px;letter-spacing:.2px;line-height:1.1}"
            b"p,li{font-size:15.5px;line-height:1.6} ul{margin:14px 0 0 20px;padding:0}"
            b"li{margin:10px 0} a{color:#fff;text-decoration:underline} em{font-style:italic}</style>"
            b"</head><body><div class=wrap>"
            b"<h1>404 Web Site not found.</h1>"
            b"<p>You may be seeing this error due to one of the reasons listed below :</p>"
            b"<ul><li>Custom domain has not been configured inside Azure. See "
            b"<a href='https://learn.microsoft.com/en-us/azure/app-service/app-service-web-tutorial-custom-domain'>"
            b"how to map an existing domain</a> to resolve this.</li>"
            b"<li>Client cache is still pointing the domain to old IP address. Clear the cache by running "
            b"the command <em>ipconfig/flushdns.</em></li></ul>"
            b"<p style='margin-top:20px'>Checkout "
            b"<a href='https://learn.microsoft.com/en-us/azure/app-service/manage-custom-dns-buy-domain'>"
            b"App Service Domain FAQ</a> for more questions.</p>"
            b"</div></body></html>"
        )

    def _send_not_found(self):
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(self.AZURE_404)

    def _strip_token_params(self, raw_path: str) -> str:
        """Return path with token/__auth/__gate/GATE_COOKIE_NAME removed from query. Keep other params and hash-less."""
        try:
            parsed = urllib.parse.urlparse(raw_path)
            qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
            for k in ("token", "__auth", "__gate", GATE_COOKIE_NAME):
                qs.pop(k, None)
            new_q = urllib.parse.urlencode(qs, doseq=True)
            clean = parsed.path or "/"
            if new_q:
                clean += "?" + new_q
            return clean
        except Exception:
            return "/"

    def _token_from_query(self, raw_path: str) -> str:
        try:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(raw_path).query, keep_blank_values=True)
            for k in ("token", "__auth", "__gate", GATE_COOKIE_NAME):
                v = qs.get(k, [""])[0]
                if v:
                    return v
        except Exception:
            pass
        return ""

    def _handle_token_query(self) -> bool | None:
        """If URL carries a token param, consume it: valid -> 302 Set-Cookie to clean URL, invalid -> 404. Return True if handled."""
        tok = self._token_from_query(self.path)
        if not tok:
            return None
        if GATE_ENABLED and tok == GATE_TOKEN:
            if GATE_POLICY == "both" and not ip_allowed(self._client_ip()):
                self._send_not_found()
                return True
            clean = self._strip_token_params(self.path)
            if clean.startswith("/unlock"):
                clean = "/"
                # preserve non-token query params after /unlock?token=...
                try:
                    import urllib.parse as _up
                    qs = _up.parse_qs(_up.urlparse(self.path).query, keep_blank_values=True)
                    for k in ("token", "__auth", "__gate", GATE_COOKIE_NAME):
                        qs.pop(k, None)
                    nq = _up.urlencode(qs, doseq=True)
                    if nq:
                        clean = "/?" + nq
                except Exception:
                    clean = "/"
            # avoid redirect loop to same token URL
            if clean == self.path:
                clean = "/"
            self.send_response(302)
            self.send_header("Set-Cookie", f"{GATE_COOKIE_NAME}={GATE_COOKIE_VALUE}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax")
            # short-lived cache bust: don't cache the 302
            self.send_header("Cache-Control", "no-store")
            self.send_header("Location", clean)
            self.end_headers()
            return True
        # token present but wrong -> hide gate
        self._send_not_found()
        return True

    def _gate_check(self) -> bool:
        # health path exempt
        if self.path == HEALTH_PATH or self.path.startswith(HEALTH_PATH + "?"):
            return True
        # unlock endpoint is handled before gate
        if self.path.startswith("/unlock"):
            return True

        has_cookie = has_valid_cookie(self.headers.get("Cookie", ""))
        client_ip = self._client_ip()
        has_ip = ip_allowed(client_ip)

        # Neither gate configured: open access
        if not GATE_ENABLED and not ALLOWED_RAW:
            return True

        # Only IP gate enabled
        if not GATE_ENABLED and ALLOWED_RAW:
            if not has_ip:
                self._send_not_found()
                return False
            return True

        # Only Token gate enabled
        if GATE_ENABLED and not ALLOWED_RAW:
            if not has_cookie:
                self._send_not_found()
                return False
            return True

        # Both gates configured:
        if GATE_POLICY == "both":
            # Strict mode: must be on allowed IP AND have valid token/cookie
            if not has_ip or not has_cookie:
                self._send_not_found()
                return False
            return True
        else:
            # Flexible mode ('either', default):
            # Allowed IP grants direct access without token ("enter ips only")
            # OR a valid token/cookie grants access from any IP
            if has_ip:
                if not has_cookie and GATE_ENABLED:
                    self._should_set_cookie = True
                return True
            if has_cookie:
                return True
            self._send_not_found()
            return False

    def do_GET(self):
        # One-time token URL on any path: /?token=... or /any?__auth=... -> Set-Cookie then 302 to clean URL
        if self._handle_token_query() is not None:
            return
        # unlock issuance (kept for backwards compat)
        if self.path.startswith("/unlock"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            token = qs.get("token", [""])[0]
            if GATE_ENABLED and token == GATE_TOKEN:
                if GATE_POLICY == "both" and not ip_allowed(self._client_ip()):
                    self._send_not_found()
                    return
                self.send_response(302)
                self.send_header("Set-Cookie", f"{GATE_COOKIE_NAME}={GATE_COOKIE_VALUE}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax")
                self.send_header("Location", "/")
                self.end_headers()
                return
            self._send_not_found()
            return
        if not self._gate_check():
            return
        return super().do_GET()

    def do_HEAD(self):
        # Mirror GET token handling for curl -I
        if self._handle_token_query() is not None:
            return
        if self.path.startswith("/unlock"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            token = qs.get("token", [""])[0]
            if GATE_ENABLED and token == GATE_TOKEN:
                if GATE_POLICY == "both" and not ip_allowed(self._client_ip()):
                    self._send_not_found()
                    return
                self.send_response(302)
                self.send_header("Set-Cookie", f"{GATE_COOKIE_NAME}={GATE_COOKIE_VALUE}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax")
                self.send_header("Location", "/")
                self.end_headers()
                return
            self._send_not_found()
            return
        if not self._gate_check():
            return
        return super().do_HEAD()

    # POST unlock and gated operations
    def do_POST(self):
        clean_path = self.path.split("?")[0]
        if clean_path in ("/__gate_unlock", "/unlock"):
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length) if length > 0 else b""
            token = ""
            try:
                import json
                data = json.loads(body.decode("utf-8"))
                token = str(data.get("token", "")).strip()
            except Exception:
                try:
                    qs = urllib.parse.parse_qs(body.decode("utf-8"))
                    token = qs.get("token", [""])[0].strip()
                except Exception:
                    pass
            if GATE_ENABLED and token == GATE_TOKEN:
                if GATE_POLICY == "both" and not ip_allowed(self._client_ip()):
                    self._send_not_found()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Set-Cookie", f"{GATE_COOKIE_NAME}={GATE_COOKIE_VALUE}; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(b'{"ok":true}')
                return
            self._send_not_found()
            return

        if not self._gate_check():
            return
        return super().do_POST()

if __name__ == "__main__":
    print(f"[gate] root={ROOT} port={PORT} enabled={GATE_ENABLED} cookie={GATE_COOKIE_NAME} allowed={ALLOWED_RAW or '(any)'} health={HEALTH_PATH}")
    if GATE_ENABLED:
        print(f"[gate] unlock: /unlock?token={GATE_TOKEN[:4]}***  (full token in App Settings GATE_TOKEN)")
    else:
        print("[gate] GATE_TOKEN not set - gate disabled, serving public (set GATE_TOKEN + ALLOWED_IPS to enable)")
    http.server.ThreadingHTTPServer(("", PORT), GateHandler).serve_forever()
