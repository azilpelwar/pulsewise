# Deploying to https://health.zilpelwar.com (owner steps)

Nothing here is done by the build agent: DNS, certificates, servers and databases are yours. The same images run
everywhere; only environment variables differ (`.env.example` lists every one).

## What runs where

```
browser --HTTPS--> host TLS proxy --HTTP--> web (nginx, 127.0.0.1:8080) --> app (Fastify, 127.0.0.1:3000) --> Postgres
```

- Camera and microphone only work in a secure context, so everything off localhost must be HTTPS (FR-42).
- The web container serves the UI and proxies `/api`, so there is one origin and no CORS.
- Both ports bind loopback in `docker-compose.cloud.yml`. Do not publish them on `0.0.0.0` (D-26): the app trusts
  `X-Forwarded-For` and `X-Forwarded-Proto` from the proxy chain only.

## Profiles

| Profile | Command | Database | `TRUST_PROXY_HOPS` |
|---|---|---|---|
| Local | `docker compose up --build` (UI on :8080) | `db` service in the file | 1 (nginx) |
| Demo tunnel | local profile plus a tunnel agent pointing at `localhost:8080`; set `TRUST_PROXY_HOPS=2`, `PUBLIC_ORIGIN=https://<tunnel host>` and a real `JWT_SECRET` (below); optionally `REGISTRATION_MODE=invite` to keep strangers out (registration is open by default) | `db` service | 2 (tunnel + nginx) |
| Cloud | `docker compose -f docker-compose.cloud.yml up -d --build` | external, `DATABASE_URL` | 2 (host proxy + nginx) |

Compose publishes the web container on `127.0.0.1:8080` only, so a tunnel agent on the same host works but other machines on the LAN cannot reach it; widen that binding only after setting a real `JWT_SECRET` (the app refuses the compose default secret with `TRUST_PROXY_HOPS` >= 2 or a non-open `REGISTRATION_MODE`).

**Any public profile (demo tunnel or cloud) needs a real `JWT_SECRET`**, generated with `openssl rand -base64 48`. The
local compose file ships a public default secret and `REGISTRATION_MODE=open`; the app refuses to start when that
default is combined with a public https `PUBLIC_ORIGIN`, but do not rely on the guard: export your own values, e.g.
`JWT_SECRET=$(openssl rand -base64 48) PUBLIC_ORIGIN=https://<host> REGISTRATION_MODE=invite docker compose up -d`.

A wrong hop count fails safe but is not harmless: too low and every visitor shares the proxy's IP (per-IP limits
trip for everyone); too high and a client could forge its IP. Use 2 only when a proxy really sits in front of nginx.

## 1. DNS

Create an `A` (and `AAAA` if you have IPv6) record for `health.zilpelwar.com` pointing at the server's public IP.

## 2. Environment

Create `.env` next to `docker-compose.cloud.yml` (`cp .env.example .env`; never commit it) or use the host's secret store. The cloud compose file reads `.env` into the app container (optional file), so every variable in `.env.example` reaches it; `DATABASE_URL`, `JWT_SECRET` and `PUBLIC_ORIGIN` are required and compose stops without them.

| Variable | Value |
|---|---|
| `PUBLIC_ORIGIN` | `https://health.zilpelwar.com` (turns on the HTTPS redirect and HSTS) |
| `DATABASE_URL` | your managed Postgres, e.g. `postgres://user:pass@host:5432/db?sslmode=require` |
| `JWT_SECRET` | `openssl rand -base64 48`. The app refuses to start in production with the dev value, a placeholder, or fewer than 32 characters |
| `REGISTRATION_MODE` | `open` (default in every profile, CR-1.19), `invite` or `closed` |
| `MAIL_TRANSPORT` | `smtp` or `resend` (required: the app refuses to start in production without one, and refuses `console`). See "Sign-in email" below |
| `MAIL_FROM` | sender, e.g. `Pulsewise <no-reply@health.zilpelwar.com>` (a domain your mail provider verified) |
| `PUBLIC_BASE_URL` | base of the emailed sign-in link; default `PUBLIC_ORIGIN` (never taken from the request's Host header) |
| `COOKIE_SECURE` | `auto` (default: `Secure` on HTTPS requests from the trusted proxy), `true` or `false` |
| `APP_NAME` | display name, default `Pulsewise` (CR-2.1) |
| `COACH_PROVIDERS` | `rules` (built-in, no model). For a hosted model add its name, e.g. `hosted,rules`, plus `COACH_HOSTED_*` (see `.env.example`); keep the token in the secret store |

Managed Postgres: the migrations run `CREATE EXTENSION` for `pgcrypto` and `citext`, so the database user must be
allowed to (or an admin must create both extensions in the target database first). Many providers allow this only for
a privileged role or via their console.

Check the file without building anything: `make cloud-config`.

### Sign-in email (CR-1.6, D-46)

Sign-in is by a 6-digit code or a link sent by email, so production needs a real mail account. Choose one:

- **SMTP** (any provider): `MAIL_TRANSPORT=smtp`, `MAIL_SMTP_URL=smtps://<user>:<password>@<host>:465` (or
  `smtp://...:587`, upgraded with STARTTLS when the server offers it). The URL holds a password: keep it in `.env` or
  the secret store.
- **Resend** (HTTPS API): `MAIL_TRANSPORT=resend`, `MAIL_RESEND_API_KEY=<key>` (secret store),
  `MAIL_RESEND_URL=https://api.resend.com/emails`.

Both need `MAIL_FROM` on a domain the provider has verified (SPF/DKIM), or messages land in spam. The code and link
live 10 minutes (`LOGIN_CODE_TTL_MIN`); starts are limited to 5 per email and 20 per IP per hour, verifies to 30 per
IP per 15 minutes. The app never logs codes, links, tokens or cookies; only the development `console` transport
prints them, and it is refused when `NODE_ENV=production`.

Locally, `docker compose up` sends through Mailpit (`axllent/mailpit`): open http://localhost:8025 to read the code.
With `make db` plus `npm run dev` on the host, start Mailpit too (`docker compose -f docker-compose.yml -f
docker-compose.dev.yml up -d mailpit`) and set `MAIL_TRANSPORT=smtp MAIL_SMTP_URL=smtp://127.0.0.1:1025`, or use
`MAIL_TRANSPORT=console` and read the code from the app log.

## 3. TLS

Terminate TLS on the host and forward to `127.0.0.1:8080`. The proxy must send `X-Forwarded-Proto` and
`X-Forwarded-For`, and must serve plain HTTP on port 80 too (it forwards that to nginx, which redirects to HTTPS
because of `X-Forwarded-Proto: http`). Caddy does all of this with automatic certificates:

```
health.zilpelwar.com {
  reverse_proxy 127.0.0.1:8080
}
```

(Caddy also redirects port 80 itself.) With nginx or another proxy, add `proxy_set_header X-Forwarded-Proto $scheme;`
and `proxy_set_header X-Forwarded-For $remote_addr;` (overwrite, do not append client-supplied values).

WebSockets (CR-4, phones as extra cameras): the proxy must pass the upgrade on `/api/camera-links/socket`. Caddy does it by
itself. In Nginx Proxy Manager turn on "Websockets Support" on the proxy host. In plain nginx add `proxy_http_version 1.1;`,
`proxy_set_header Upgrade $http_upgrade;` and `proxy_set_header Connection "upgrade";`. Without it the phone page stays on
"Connecting"; everything else works. Run one app instance (D-51).

Phones need HTTPS for their camera and cannot open `localhost`, so to try this from a laptop use the demo tunnel profile above
and open the app at the tunnel's address on the computer too.

Firewall: open only ports 80 and 443 on the host. The compose file publishes the web container on
`127.0.0.1:8080` only and the app publishes nothing; never open 3000, 8080 or the Postgres port to the internet.

## 4. Start

```
docker compose -f docker-compose.cloud.yml up -d --build
docker compose -f docker-compose.cloud.yml ps        # app and web healthy
```

Migrations run on app start. Shutdown is graceful on `SIGTERM`.

## 5. First invite code

With `REGISTRATION_MODE=invite` nobody can register without a code. The script is compiled into the image:

```
docker compose exec app node dist/scripts-app/invite-create.js --uses 1 --days 14
```

On the cloud profile add `-f docker-compose.cloud.yml` after `docker compose`, or simply run `make invite-prod` (uses the cloud file; `make invite-prod COMPOSE_FILE=docker-compose.yml` for the local one, `USES=` and `DAYS=` adjust the code). Run this once after the first start to create the first invite code. The code is
printed once and only its hash is stored; lost codes cannot be recovered, create a new one. Locally, without Docker,
`npm run invite:create -- --uses 1 --days 14` does the same through tsx.

## 6. Smoke check (AC-15)

```
make smoke                         # https://health.zilpelwar.com
make smoke URL=https://other.example
```

It runs `scripts/smoke.sh` (health body, HTTP redirects to HTTPS, HSTS, CSP, UI loads, API reachable) and then
checks `Permissions-Policy: camera=(self), microphone=(self)` and the NFR-8 CSP values. (`scripts/smoke.sh` has a known harness bug: its `/api` check requests `/api/api/healthz`, because `HEALTH_PATH` already starts with `/api`. `make smoke` therefore runs it with `CAP_API=no`; its health check already requests `/api/healthz` through the proxy, so the same route stays covered.) Expect `✅ smoke check passed`
and `✅ NFR-8 headers match`. By hand: `curl -sSI http://health.zilpelwar.com/api/healthz` is a 308 to https, and
`curl -sSI https://health.zilpelwar.com/` shows `strict-transport-security`.

Then open the site in Chrome, start a workout and confirm the camera prompt appears (needs HTTPS). This and the
real-domain checks above are **manual-pending** until you have run them; the repository's tests cover the same
behaviour only on localhost and in a local nginx container.

## 7. Backups

The app is stateless; all data is in Postgres (users, plans, sessions, invite hashes, rate-limit counters, coach
budgets). Back up the database, not the containers:

- Managed Postgres: enable the provider's automated backups and point-in-time recovery; test a restore once.
- Self-run Postgres: `pg_dump --format=custom "$DATABASE_URL" > pulsewise-$(date +%F).dump` from cron, copy it off the
  host, restore with `pg_restore --clean --dbname "$DATABASE_URL" file.dump`.
- Keep `JWT_SECRET` in your secret store. Changing it signs everyone out but loses no data.

## Updating

`git pull && docker compose -f docker-compose.cloud.yml up -d --build`. New migrations apply on start; `index.html`
is always revalidated, hashed assets (including the pose model and WASM under `/mediapipe/`) are cached for a year.
