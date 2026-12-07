# Red team report

## Run 1 (mid-way, 2026-12-07)

- **Attacker:** fresh-context subagent (Claude Opus 5.5) given only the sandbox from `./scripts/attack-sandbox.sh prepare`
  (spec, attack rules, target note). The `claude` CLI is not signed in here, so `attack-sandbox.sh start` was not used.
  Its findings cite only spec lines and HTTP behaviour: no sign of contamination.
- **Target env:** `docker compose -p pwrt up -d` with repo defaults: `REGISTRATION_MODE=open`, `COACH_PROVIDERS=rules`,
  `RATE_LIMIT_MAX=300`, access token 3600 s (no short timers: TTL boundaries out of scope this run).
- **Fresh boot:** images built in 28 s (cached deps), health `{"status":"ok"}` 10 s after `up`, no warnings or errors in
  the app log. `restart app`: back in 2 s, a user registered before the restart logs in after it.
- **Invariants (SQL on the attacked DB):** duplicate set logs 0, users with more than one active plan 0, negative
  coach usage 0, invites over `max_uses` 0.
- **Log scan:** every value in `redteam/findings/sent-secrets.txt` and any JWT: 0 hits in `docker compose logs app`.
- **Result:** 0 FAIL, 3 RISK. Rerun on a fresh DB (`make redteam`): 46 PASS, 2 SKIP (limit probes, run manually by the
  attacker), 1 FAIL `summary bullets 3-5 & source` = 429: the shared probe user had used its 5-per-minute coach quota
  in the earlier areas. Rerun of the conformance area alone a minute later: 24/24 PASS. Not a product failure; the
  probe is left as written.

| probe | expected (SPEC line) | before | after |
|---|---|---|---|
| RISK empty JSON body on no-body POST (`/coach/plan`, `/coach/summary`) | 201 as without the header (FR-28, SPEC.md:258) | 400 VALIDATION_ERROR | 201 (D-43, test/plans.test.ts) |
| RISK rules next-set flagged `clamped:true` for an in-step answer | SPEC.md:458 example 1: increase allowed, `clamped` false | `clamped:true, max_step_reps` when the logged target differed from the plan target | coach gets the server reference target; `clamped:false` (D-43, test/coach-next-set.test.ts) |
| RISK `?limit=101` | "max 100" (api-contract) | 400 VALIDATION_ERROR | accepted: 400 kept (D-43) |

**Skipped / not testable from outside:** provider failover and the global budget (only `rules` configured), invite flow
(`REGISTRATION_MODE=open`), camera, pose, voice and FPS (browser-only), TTL boundaries past 1 h, stored XSS in the
rendered DOM (no browser for the attacker; React renders text only and no `dangerouslySetInnerHTML` exists).

**Load:** `make load` ran on an isolated stack but `load/smoke.js` is still the harness template (it calls `/health`
without the `/api` prefix), so its numbers are meaningless. Adapting it is the `/load-test` step (S27).
