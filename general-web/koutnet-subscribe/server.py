#!/usr/bin/env python3
"""KOutNet mailing list subscription endpoint.

Accepts POST /api/subscribe with JSON {"email": "...", "lists": ["dev", ...]}
and asks GNU Mailman to create the subscriptions.  Mailman sends its own
confirmation e-mail, so this stays a double opt-in flow.
"""

import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAILMAN_URL = os.environ.get("MAILMAN_URL", "http://127.0.0.1:8001/3.1")
MAILMAN_USER = os.environ.get("MAILMAN_USER", "")
MAILMAN_PASS = os.environ.get("MAILMAN_PASS", "")
DOMAIN = "koutnet.pw"
ALLOWED = ("announce", "dev", "security", "roadmap")

RATE_LIMIT = 5
RATE_WINDOW = 600
_rate = {}

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def mailman_request(path, payload):
    url = MAILMAN_URL.rstrip("/") + path
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    token = base64.b64encode(
        f"{MAILMAN_USER}:{MAILMAN_PASS}".encode("utf-8")
    ).decode("ascii")
    req.add_header("Authorization", "Basic " + token)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", "replace")
    except Exception as exc:  # noqa: BLE001 - report any transport error
        return 0, str(exc)


class Handler(BaseHTTPRequestHandler):
    server_version = "KOutNetSubscribe/1.0"

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"ok": True})
        else:
            self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        if self.path not in ("/api/subscribe", "/api/mail-subscribe"):
            self._json(404, {"ok": False, "error": "not found"})
            return

        ip = self.headers.get("X-Forwarded-For", self.client_address[0])
        ip = ip.split(",")[0].strip()
        now = time.time()
        hits = [t for t in _rate.get(ip, []) if now - t < RATE_WINDOW]
        if len(hits) >= RATE_LIMIT:
            self._json(429, {"ok": False, "error": "Слишком много попыток. Попробуй позже."})
            return
        hits.append(now)
        _rate[ip] = hits

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 4096:
                raise ValueError("bad size")
            payload = json.loads(self.rfile.read(length))
        except Exception:
            self._json(400, {"ok": False, "error": "Некорректный запрос."})
            return

        email = str(payload.get("email", "")).strip().lower()
        lists = payload.get("lists", [])
        if not EMAIL_RE.match(email) or len(email) > 254:
            self._json(400, {"ok": False, "error": "Похоже, email неправильный."})
            return
        if not isinstance(lists, list):
            self._json(400, {"ok": False, "error": "Выбери хотя бы одну рассылку."})
            return
        lists = [str(x) for x in lists if str(x) in ALLOWED]
        lists = list(dict.fromkeys(lists))
        if not lists:
            self._json(400, {"ok": False, "error": "Выбери хотя бы одну рассылку."})
            return

        results = {}
        ok = False
        for name in lists:
            status, body = mailman_request(
                "/members",
                {
                    "list_id": f"{name}.{DOMAIN}",
                    "subscriber": email,
                    "pre_verified": False,
                    "pre_confirmed": False,
                    "pre_approved": False,
                },
            )
            if status in (200, 201, 202):
                results[name] = "confirmation_sent"
                ok = True
            elif status == 409 or "already" in body.lower():
                results[name] = "already_subscribed"
                ok = True
            else:
                results[name] = "error"

        if not ok:
            self._json(
                502,
                {"ok": False, "error": "Почтовый сервер не принял запрос. Попробуй позже.", "results": results},
            )
            return

        all_already = all(v == "already_subscribed" for v in results.values())
        message = (
            "Ты уже подписан на выбранные рассылки."
            if all_already
            else "Готово! Проверь почту и подтверди подписку."
        )
        self._json(200, {"ok": True, "results": results, "message": message})

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 3102), Handler)
    server.serve_forever()
