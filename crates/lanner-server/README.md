# lanner-server

Local / Docker Axum server. Same four routes as the Cloudflare Worker (`worker/src/index.ts`):
`GET /api/healthz`, `POST /api/decide`, `POST /api/router-guard`, `GET /api/audit?limit=`.
Policy is `../lanner-policy`. Audit is an in-memory hash chain behind the `AuditStore` trait (`src/audit.rs`), so `lanner-store` can plug in.

Run: `LANNER_BIND=127.0.0.1:8787 cargo run`. Settings (`src/config.rs`): `LANNER_BIND` (required), `LANNER_BODY_LIMIT_BYTES`, `LANNER_RATE_LIMIT`, `LANNER_RATE_WINDOW_MS`, `LANNER_TRUST_PROXY`. Unknown `LANNER_*` or bad values stop boot and name the variable.

Test: `cargo test`. The parity test needs `node` and `parity/node_modules` (`npm install` in `parity/`, or symlink an install that has miniflare and esbuild). It runs the unmodified Worker locally and diffs every response and the audit chain.

Docker: `docker build -f crates/lanner-server/Dockerfile -t lanner-server .` from the workspace root (the server is a workspace member).
