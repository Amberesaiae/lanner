Supplementary tracer run (backend-first-principles, `--no-install`) on a scratch copy of `frontend/` whose tsconfig `include` was widened to `["src","server","api"]`.
Reason: the stock run (`../code/`) only indexes `frontend/src` because `frontend/tsconfig.json:15` includes only `src`. No project file was changed.
Blind spots: Vercel `export const GET = handler(...)` and `handleSchedule(...)` files are not recognised as entry points, so server functions show as test-only/dead. Library calls are unresolved (no install).
