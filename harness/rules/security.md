---
description: Security rules (OWASP API Top 10) — apply to all route, auth and DB code
globs: src/**
alwaysApply: false
---

# Security — assume the API will be attacked

## Broken object-level authorization (the #1 attack)
- Every query for a user-owned resource includes the owner: `WHERE id = $1 AND user_id = $2`.
- Take the user id from the verified JWT only — never from body, query or path.
- Other users' resources return 404 (do not reveal existence).
- Write a test for each resource: user B cannot read/update/delete user A's item.

## Mass assignment
- zod schemas list allowed fields explicitly; strip unknown keys. Never spread `req.body` into SQL or objects.
- Clients can never set: `id`, `userId`, `role`, `balance`, `createdAt`, status fields the server controls.

## Injection
- Parameterized queries only. Dynamic `ORDER BY` / column names come from a whitelist map, never from input.

## Auth
- Passwords: scrypt with per-user random salt, `timingSafeEqual` to compare. Min length 8.
- JWT: HS256, secret from env (a committed default is fine for local dev only; document it as dev-only and require a real secret in production), `exp` ≤ 1h.
  Reject `alg: none`. Verify on every protected route via an `authenticate` preHandler.
- Login errors are identical for "no such user" and "wrong password" (401, same message).
- Never return password hashes or tokens in list/detail responses.

## Input limits
- `bodyLimit` 100kb. String max lengths on every field. Numbers: min/max, integers where expected.
- Reject negative/zero amounts where they make no sense. Validate UUID format on path params (400, not 500).

## Abuse
- `@fastify/rate-limit`: global limit + stricter on `/auth/*` (e.g. 10/min per IP).
- `@fastify/helmet` on. CORS restricted to what the spec needs.
- Valid-but-harmful use (cost abuse of model calls, scraping, account farming, quotas, spam relays) is covered per
  capability in `harness/rules/abuse.md`.

## Leakage
- Error handler never returns stack traces, SQL, or internal messages on 500.
- Logs never contain passwords, tokens, or full card/account numbers. Use pino `redact`.
- No real secrets in the repo. `npm audit --omit=dev` has no high/critical findings.

## Feature-specific attacks (apply each block whose feature the spec has)
The generic checks above miss attacks that only exist because of a feature. When SPEC.md has the feature, the
rule applies, `/security-audit` writes tests for it and `/redteam` probes it from outside.
- **Outbound requests to user-supplied URLs** (webhooks, callbacks, imports by URL, link previews): SSRF guard on
  every request *and every redirect hop*, after DNS resolution: reject loopback, private, link-local (incl.
  `169.254.169.254`), CGNAT, multicast, `0.0.0.0`, IPv6 equivalents (`::1`, `fc00::/7`, `fe80::/10`, IPv4-mapped),
  and alternate spellings (decimal `2130706433`, octal, hex, short forms). Only `http`/`https`. Timeouts and a
  response-size cap. Pin the resolved IP for the connection (DNS rebinding). For tests and `/redteam` only, an
  env allowlist (e.g. `OUTBOUND_ALLOWED_HOSTS`, default empty) lets a local receiver through; never on by default.
- **Signed outbound messages** (webhooks): HMAC over the exact bytes sent, timestamp in the signed payload, secret
  shown once; retries with backoff are bounded and idempotent on the receiver side (stable delivery id).
- **CSV / spreadsheet export**: neutralise formula injection: a cell starting with `=`, `+`, `-`, `@`, tab or CR is
  prefixed with `'` (keep the value, don't drop the row). Quote every field; no CRLF splitting.
- **CSV / file import**: size and row limits, encoding checked, per-row errors reported without aborting silently,
  the same validation as the API for each row.
- **File upload**: allowlist by magic bytes, never by extension or client `Content-Type`; reject polyglots (valid
  header followed by HTML/script); size cap enforced while streaming; server-generated file names; served with
  `Content-Type` from the detected type, `X-Content-Type-Options: nosniff`, and `Content-Disposition` where needed.
- **Logs**: run the app's own log output through a scan (passwords, tokens, JWTs, card or account numbers, secrets,
  one-time codes): pino `redact` paths cover request bodies and headers, not only `authorization`.
- **LLM features** (`CAP_LLM=yes`, `harness/rules/llm.md`): prompt injection through every user field that reaches a
  prompt (instructions to ignore rules, leak the system prompt, call tools, change the output format); model output
  treated as untrusted (schema-validated, never executed or rendered as HTML); rate limits and a cost cap on every
  endpoint that triggers a call (cost abuse is a denial of service); no secrets or other users' data in prompts.
- **Media** (`CAP_MEDIA≠none`, `harness/rules/media.md`): streaming size limits, magic-byte and probe type checks,
  decompression bombs, oversized dimensions or durations, tool argument injection, per-file access checks, signed
  URL expiry, range-request handling.
- **Headers per capability** (helmet defaults plus only what the product needs; never `unsafe-inline` scripts, never
  `*`): WebAssembly or on-device ML (`CAP_ML=browser`) → `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'
  blob:`; captured or generated media → `media-src 'self' blob:`, `img-src 'self' blob: data:`; camera/microphone →
  `Permissions-Policy: camera=(self), microphone=(self)` and everything else off; realtime → `connect-src 'self'`
  plus the same-origin `wss:`. Model files, WASM and workers are **self-hosted** (served from the app with long cache
  headers and a content hash in the name), never loaded from a CDN at runtime.
- **Tokens or codes users present** (invites, reset links, access codes, passes): unguessable (≥128 bits), single use where the
  spec implies it, compared in constant time, rate limited.


## Deployment (only when SPEC.md asks for one; deploying itself is always the human's step)
- Same build everywhere: environment differences are env vars only (`.env.example` lists every one with a safe
  placeholder, never a real value). Secrets come from env vars or the host's secret store, never from files in the repo.
- One origin: the web container serves the UI and proxies `/api` (no CORS in production either).
- HTTPS everywhere off localhost (camera and microphone only work in a secure context): the app trusts the proxy's
  `X-Forwarded-Proto` only from the configured proxy, sets HSTS, and redirects HTTP.
- `HEALTH_PATH` returns exactly `HEALTH_BODY`: no versions, hostnames, env or secrets.
- Stateless app containers: sessions, counters, rate limits and job state live in the database or another shared
  store (`harness/rules/correctness.md`), so restarts and extra instances lose nothing.
- `scripts/smoke.sh <base-url>` is the post-deploy check the human runs: health body, HTTPS redirect, security
  headers, the UI loads, one API call.
