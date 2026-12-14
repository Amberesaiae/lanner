#!/usr/bin/env python3
"""Deploy Lanner frontend/dist as static assets on Worker `lanner` (menamber25).

Flow (Cloudflare Direct Uploads):
  1. POST assets-upload-session with manifest {path: {hash, size}}
     hash = sha256(base64(content) + extension).hex[:32]
  2. POST /workers/assets/upload?base64=true per bucket, Bearer = session jwt,
     multipart parts named by hash, base64 content, per-file Content-Type
  3. PUT /workers/scripts/lanner multipart: metadata (assets jwt + SPA config
     + D1/R2/assets bindings) + index.js + policy.js modules
"""
import base64, hashlib, json, mimetypes, os, sys, urllib.request, urllib.error, uuid

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request

ACCT = "1b4bfa61b77648c5bb6ad2dfc6f29b69"
BASE = "https://api.cloudflare.com/client/v4"
# Repo layout: this script lives at worker/scripts/deploy-assets.py.
# DIST: Vite build output (run `npm --prefix frontend run build` first).
# WORKER_DIST: type-stripped modules of worker/src/*.ts (index.js + policy.js + intake.js + intake-session.js).
# Both overridable via env for one-off runs.
_HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.environ.get("LANNER_DIST") or os.path.normpath(os.path.join(_HERE, "..", "..", "frontend", "dist"))
WORKER_DIST = os.environ.get("LANNER_WORKER_DIST") or os.path.normpath(os.path.join(_HERE, "..", "dist"))

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("font/woff2", ".woff2")

def api_token_call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Accept", "application/json")
    if data:
        req.add_header("Content-Type", "application/json")
    add_surrogate_to_request(req, "custom.cloudflare-jingo", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.build_opener().open(req, timeout=120) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        print("ERR", method, path, e.code, e.read().decode()[:2000])
        sys.exit(1)

# 1. Manifest
manifest, by_hash = {}, {}
for root, _, files in os.walk(DIST):
    for name in files:
        full = os.path.join(root, name)
        rel = "/" + os.path.relpath(full, DIST).replace(os.sep, "/")
        content = open(full, "rb").read()
        ext = os.path.splitext(name)[1][1:]
        h = hashlib.sha256((base64.b64encode(content).decode() + ext).encode()).hexdigest()[:32]
        manifest[rel] = {"hash": h, "size": len(content)}
        by_hash[h] = (rel, full, content)
print(f"manifest: {len(manifest)} files, {sum(v['size'] for v in manifest.values())} bytes")

status, out = api_token_call("POST", f"/accounts/{ACCT}/workers/scripts/lanner/assets-upload-session",
                             {"manifest": manifest})
session_jwt = out["result"]["jwt"]
buckets = out["result"]["buckets"]
print(f"session: status={status}, buckets={len(buckets)}, files to upload={sum(len(b) for b in buckets)}")

# 2. Upload per bucket
completion_jwt = session_jwt if not buckets else None
for i, bucket in enumerate(buckets):
    boundary = "----lannerassets" + uuid.uuid4().hex
    parts = []
    for h in bucket:
        rel, full, content = by_hash[h]
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        disp = f'form-data; name="{h}"; filename="{os.path.basename(full)}"'
        parts.append(f"--{boundary}\r\nContent-Disposition: {disp}\r\nContent-Type: {ctype}\r\n\r\n".encode()
                     + base64.b64encode(content) + b"\r\n")
    body = b"".join(parts) + f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(f"{BASE}/accounts/{ACCT}/workers/assets/upload?base64=true",
                                 data=body, method="POST")
    req.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    req.add_header("Authorization", f"Bearer {session_jwt}")
    try:
        with urllib.request.build_opener().open(req, timeout=300) as resp:
            res = json.loads(resp.read().decode())
            print(f"bucket {i+1}/{len(buckets)}: {resp.status} jwt={'yes' if res.get('result', {}).get('jwt') else 'no'}")
            if res.get("result", {}).get("jwt"):
                completion_jwt = res["result"]["jwt"]
    except urllib.error.HTTPError as e:
        print("ERR upload bucket", i + 1, e.code, e.read().decode()[:2000])
        sys.exit(1)
if not completion_jwt:
    print("ERR: no completion jwt")
    sys.exit(1)

# 3. Redeploy script with assets attached
with open(os.path.join(WORKER_DIST, "index.js"), "rb") as f:
    index_js = f.read()
with open(os.path.join(WORKER_DIST, "policy.js"), "rb") as f:
    policy_js = f.read()
extra_modules = {}
for _name in ("intake.js", "intake-session.js"):
    _path = os.path.join(WORKER_DIST, _name)
    if os.path.exists(_path):
        with open(_path, "rb") as f:
            extra_modules[_name] = f.read()
metadata = {
    "main_module": "index.js",
    "compatibility_date": "2026-12-01",
    "keep_bindings": ["secret_text"],
    "bindings": [
        {"type": "d1", "name": "DB", "id": "bb111dff-6742-4916-a1b0-9b2fa727fd3e"},
        {"type": "r2_bucket", "name": "MEDIA", "bucket_name": "lanner-media"},
        {"type": "assets", "name": "ASSETS"},
    ],
    "assets": {
        "jwt": completion_jwt,
        "config": {"html_handling": "auto-trailing-slash",
                   "not_found_handling": "single-page-application"},
    },
}
boundary = "----lanner" + uuid.uuid4().hex
parts = []
def field(name, content, filename=None, ctype="application/octet-stream"):
    disp = f'form-data; name="{name}"' + (f'; filename="{filename}"' if filename else '')
    parts.append(f"--{boundary}\r\nContent-Disposition: {disp}\r\nContent-Type: {ctype}\r\n\r\n".encode() + content + b"\r\n")
field("metadata", json.dumps(metadata).encode(), ctype="application/json")
field("index.js", index_js, filename="index.js", ctype="application/javascript+module")
field("policy.js", policy_js, filename="policy.js", ctype="application/javascript+module")
for _name, _content in extra_modules.items():
    field(_name, _content, filename=_name, ctype="application/javascript+module")
body = b"".join(parts) + f"--{boundary}--\r\n".encode()
req = urllib.request.Request(f"{BASE}/accounts/{ACCT}/workers/scripts/lanner", data=body, method="PUT")
req.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
add_surrogate_to_request(req, "custom.cloudflare-jingo", allowed_hosts=["api.cloudflare.com"])
try:
    with urllib.request.build_opener().open(req, timeout=120) as resp:
        print("deploy:", resp.status)
        print(resp.read().decode()[:2000])
except urllib.error.HTTPError as e:
    print("ERR deploy", e.code, e.read().decode()[:3000])
    sys.exit(1)
print("DONE")
