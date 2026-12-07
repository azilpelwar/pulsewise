# ST-11 · deployment · slice
Status: todo
Spec ids: FR-34, FR-42, FR-48, NFR-8, NFR-12, NFR-13, AC-15, AC-16
Goal: As the owner I can run local, demo-tunnel and cloud profiles from env config only, with HTTPS-only headers in production.
Depends on: ST-05
Risk: 🟡 config and headers
Capabilities: api, web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-11.1 | Given the web image, when GET /, then CSP script-src 'self' 'wasm-unsafe-eval', worker-src 'self' blob:, connect-src 'self', media-src 'self' blob: and Permissions-Policy camera=(self), microphone=(self) | SPEC.md:545 | web/e2e/headers.spec.ts › sends the NFR-8 security headers |
| ST-11.2 | Given the hashed model and WASM assets, then responses carry Cache-Control public, max-age=31536000, immutable | SPEC.md:557 | web/e2e/headers.spec.ts › caches model assets long-term |
| ST-11.3 | Given PUBLIC_ORIGIN https://… and X-Forwarded-Proto http from the trusted proxy, then the API redirects to https and sends HSTS; on localhost no redirect | SPEC.md:327 | test/deployment.test.ts › redirects to HTTPS and sends HSTS behind the proxy |
| ST-11.4 | Given APP_NAME=Pulse, when GET /api/config, then appName Pulse; no literal origin or model names in src/ | SPEC.md:347 | test/deployment.test.ts › reads app name and origin from config |
| ST-11.5 | Given .env.example, then it lists every variable config.ts reads, with no real values | SPEC.md:559 | test/deployment.test.ts › documents every env var in .env.example |
| ST-11.6 | Given a fresh clone, when docker compose up --build, then /api/healthz answers within 180 s and the UI serves on 8080 with COACH_PROVIDERS=rules | SPEC.md:651 | scripts/fresh-clone-check.sh › fresh clone health |
| ST-11.7 | Given scripts/smoke.sh <url>, then it checks health shape, redirect, HSTS, CSP, Permissions-Policy (owner runs after deploy) | SPEC.md:646 | test/deployment.test.ts › smoke script checks the AC-15 items |

## Interfaces
- Files: docker-compose.yml profiles, docker-compose.cloud.yml (no db service, DATABASE_URL), web/nginx.conf, .env.example, docs/DEPLOY.md, Makefile.local targets

## Data
- none

## Files
- Writes: docker-compose*.yml, web/nginx.conf, web/Dockerfile, .env.example, docs/DEPLOY.md, test/deployment.test.ts, web/e2e/headers.spec.ts, Makefile.local
- Shared lines: src/app.ts (proxy trust, HSTS hook), src/config.ts
- @covers: deployment, health

## Out of scope
- Deploying (owner).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.
