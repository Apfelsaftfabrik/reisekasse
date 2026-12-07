#!/usr/bin/env python3
"""Reisekasse – Server ohne Abhängigkeiten (nur Python 3.9+ Standardbibliothek).

Liefert die App aus ./public aus und stellt dieselbe Sync-API bereit wie die
Cloudflare-Function (POST /api/groups/<gid>/sync). Daten liegen in einer SQLite-Datei.

  python server.py                 -> http://localhost:8787
  PORT=8080 DB_PATH=/data/rk.db python server.py

Geeignet für lokale Tests, Raspberry Pi, NAS oder einen kleinen VPS (hinter HTTPS-Proxy).
"""
import json
import mimetypes
import os
import re
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
PORT = int(os.environ.get("PORT", "8787"))
DB_PATH = os.environ.get("DB_PATH", str(ROOT / "data" / "reisekasse.db"))
GID_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
SYNC_RE = re.compile(r"^/api/groups/([^/]+)/sync$")
MAX_BODY = 30 * 1024 * 1024
MAX_RECORD = 1_500_000
MAX_CHANGES = 500

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")

Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
db = sqlite3.connect(DB_PATH, check_same_thread=False, isolation_level=None)
db.execute("PRAGMA journal_mode=WAL")
db.executescript((ROOT / "schema.sql").read_text(encoding="utf-8"))
lock = threading.Lock()

UPSERT = """
INSERT INTO records (group_id, id, updated_at, seq, data)
VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(seq), 0) + 1 FROM records WHERE group_id = ?1), ?4)
ON CONFLICT (group_id, id) DO UPDATE SET
  updated_at = excluded.updated_at, seq = excluded.seq, data = excluded.data
WHERE excluded.updated_at > records.updated_at
"""


def do_sync(gid, body):
    since = body.get("since") if isinstance(body.get("since"), int) and body.get("since") >= 0 else 0
    changes = body.get("changes") if isinstance(body.get("changes"), list) else []
    if len(changes) > MAX_CHANGES:
        return 413, {"error": "too many changes"}
    pushed = []
    with lock:
        db.execute("BEGIN")
        try:
            for r in changes:
                if not isinstance(r, dict) or not ID_RE.match(str(r.get("id", ""))):
                    continue
                if not isinstance(r.get("updatedAt"), (int, float)):
                    continue
                data = json.dumps(r, ensure_ascii=False, separators=(",", ":"))
                if len(data.encode()) > MAX_RECORD:
                    continue
                pushed.append(r["id"])
                db.execute(UPSERT, (gid, r["id"], r["updatedAt"], data))
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
        rows = db.execute(
            "SELECT id, seq, data FROM records WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT 5000",
            (gid, since)).fetchall()
        out, cursor = {}, since
        for rid, seq, data in rows:
            out[rid] = data
            cursor = max(cursor, seq)
        missing = [i for i in pushed if i not in out]
        for i in range(0, len(missing), 90):
            chunk = missing[i:i + 90]
            q = f"SELECT id, data FROM records WHERE group_id = ? AND id IN ({','.join('?' * len(chunk))})"
            for rid, data in db.execute(q, (gid, *chunk)):
                out[rid] = data
    return 200, '{"cursor":%d,"changes":[%s]}' % (cursor, ",".join(out.values()))


class Handler(BaseHTTPRequestHandler):
    server_version = "Reisekasse"

    def send(self, status, body, ctype="application/json", extra=None):
        if not isinstance(body, (bytes, str)):
            body = json.dumps(body)
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_POST(self):
        m = SYNC_RE.match(self.path.split("?")[0])
        if not m:
            return self.send(404, {"error": "not found"})
        gid = m.group(1)
        if not GID_RE.match(gid):
            return self.send(400, {"error": "invalid group id"})
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return self.send(413, {"error": "too large"})
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(body, dict):
                raise ValueError
        except ValueError:
            return self.send(400, {"error": "invalid json"})
        status, res = do_sync(gid, body)
        self.send(status, res, extra={"Cache-Control": "no-store"})

    def do_GET(self):
        path = self.path.split("?")[0].split("#")[0]
        if path.startswith("/api/"):
            return self.send(404, {"error": "not found"})
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        f = (PUBLIC / rel).resolve()
        if PUBLIC not in f.parents and f != PUBLIC or not f.is_file():
            f = PUBLIC / "index.html"
        ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith(("javascript", "json")):
            ctype += "; charset=utf-8"
        self.send(200, f.read_bytes(), ctype, {"Cache-Control": "no-cache"})

    do_HEAD = do_GET

    def log_message(self, fmt, *args):
        if os.environ.get("QUIET") != "1":
            super().log_message(fmt, *args)


if __name__ == "__main__":
    print(f"Reisekasse läuft auf http://localhost:{PORT}  (DB: {DB_PATH})")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
