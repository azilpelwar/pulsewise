---
description: "Attack the running app from outside: spec conformance, security, concurrency, idempotency, limits, fresh boot, load"
argument-hint: "[focus area, optional]"
---

# /redteam

Arguments: $ARGUMENTS

You coordinate an attack on this app; a separate attacker writes it. The attack must not be shaped by how the app
was built: you wrote the code, the tests and docs/API.md from one reading of the spec, so probes you write share its
blind spots. The **attacker** is a fresh `claude -p` session (`scripts/attack-sandbox.sh`) that gets only the spec,
the change requests, the attack rules (`harness/rules/security.md`, `harness/rules/abuse.md`, the capability rules)
and the running app's URL. It never sees the source, the tests, docs/API.md, the plan or this chat, and it never
fixes anything. You boot the app, start it, collect its findings, fix them and confirm. Expectations come from
**SPEC.md** (quote the line), never from docs/API.md or the tests. Use `docs/harness/FAILURE-DRILL.md` as the
checklist. Run it once mid-way (after the core slices) and again before `/release`. If arguments are given, pass
them as the area (`conformance`, `security`, `features`, `abuse`, `concurrency`, `time`, `change-requests`) but
still do step 1.
**Context budget:** the attacker's work stays in its own session; you read only its findings file. Its probes live
in `redteam/probes/<area>.mjs` and are rerun by `make redteam`, so later runs reuse them.
**Isolation is by absence:** the sandbox holds no source and denies reads of the repo, but it is not a hard
sandbox. If a finding cites code, file names or internals the attacker could not know from outside, say so in
docs/REDTEAM.md and treat that run as contaminated.

## Coordinator

0. **Full suite first.** `CHECK_SCOPE=full make check` green (slices were gated on affected tests; attack a build
   that passes every test).
0b. **Target.** Port, health route and body come from `harness.env` (`APP_PORT`, `HEALTH_PATH`, `HEALTH_BODY`), never
   from a default in this file. Start the app with short timers and the test-only outbound allowlist
   (`harness/rules/correctness.md` "Timers are configuration", `harness/rules/security.md` SSRF block) so expiry,
   retries and webhook delivery can be observed; write the exact env you used at the top of `docs/REDTEAM.md`.
1. **Fresh boot.** `docker compose down -v`, then `docker compose up -d --build`. Time until `HEALTH_PATH` returns
   exactly `HEALTH_BODY`; read the
   logs for errors or warnings. Restart the app container (`docker compose restart app`) and confirm it comes back
   and data survives. Anything that needs a manual step is a failure.
2. **Start the attacker.** Write the env you started the app with (short timers, outbound allowlist, receiver
   URL for webhooks) to `.harness/attack-target.md`, then
   `ATTACK_TARGET_NOTE=.harness/attack-target.md ./scripts/attack-sandbox.sh start <area or all>`. Model: a family
   in `MODEL_TIERS`, at your tier (`ATTACK_MODEL`; `harness/rules/models.md`). It runs in the background: meanwhile
   do the steps that need the repo:
   - **Short load.** `make load` with the thresholds from `/load-test`; note p95 and error rate. (Skip while the
     attacker runs its concurrency or limit areas; run it after.)
   Then `./scripts/attack-sandbox.sh wait` and `./scripts/attack-sandbox.sh collect` (copies probes and
   `redteam/findings/*.md` into the repo; refuses anything that looks like app code).
   No `claude` CLI (another agent runs the harness): `./scripts/attack-sandbox.sh prepare` and give a fresh-context
   subagent only the sandbox path and "do what ATTACKER.md says". With neither, run the attacker part yourself,
   and write "not isolated" at the top of docs/REDTEAM.md and in the review flag.
3. **Checks only you can run** (they need the repo or the database, so the attacker cannot):
   - **Invariants.** After the attacker's concurrency area, run `load/verify.sql` (no oversell, no negative values,
     no duplicates, totals add up). A broken invariant is a FAIL even if every HTTP response looked right.
   - **Log scan.** Scan `docker compose logs app` for every value in `redteam/findings/sent-secrets.txt` and for
     JWTs, passwords, card or account numbers and one-time codes. Any hit is a FAIL.
   - **Rerun.** `make redteam` (the collected probes) reproduces the attacker's FAILs on your side.
4. **Triage.** Every FAIL and RISK in the findings: confirm it against the SPEC.md line it cites. A FAIL whose spec
   reading you think is wrong is not dismissed by you: log it in docs/DECISIONS.md and raise it in the reply (in
   auto mode, ask the `product-owner` subagent). A RISK (abuse with no limit the spec states) gets the limit from
   `harness/rules/abuse.md` unless the spec rules it out.

## Attacker (what the brief tells the fresh session; for reference, do not do it yourself)

- One probe module per area in `redteam/probes/<area>.mjs`, imported by `redteam/run.mjs` (from
  `harness/templates/redteam/run.mjs`); `redteam/run.sh` sources `scripts/harness-env.sh` and defaults `BASE_URL`
  to `http://localhost:$APP_PORT`. Each probe prints `PASS|FAIL  <probe>  expected <x> (SPEC.md:<line>)  got <y>`
  or `SKIP  <probe>  <why>`; the run exits non-zero on any FAIL. A skip is never a pass. When a strict spec limit
  would turn most probes into 429s, the limit probes get their own area so two passes can run (others with the
  limit raised by its env var, then the limit probes at the default); both commands go in the header of `run.sh`.
- **conformance:** every status code, error code, field name, limit (just inside and just outside), default, unit
  and TTL SPEC.md states.
- **security:** user B on every one of user A's resources → 404; tokens none, garbage, tampered, `alg: none`, wrong
  secret, expired → 401; mass assignment; injection in every string field and query param; oversize body,
  malformed JSON, wrong content type, invalid ids, huge or negative pagination; login timing; stored XSS if `web/`.
- **features:** every "Feature-specific attacks" block in `harness/rules/security.md` the spec has (SSRF incl.
  redirects and alternate IP spellings, CSV formula injection, magic bytes and polyglots, token guessing and reuse,
  webhook signature, retries, timeouts against a local receiver).
- **abuse:** every block of `harness/rules/abuse.md` whose capability is on, plus SPEC.md's Abuse cases (AB-n).
- **concurrency:** 50–200 parallel requests at one scarce resource; idempotency key replayed sequentially, in
  parallel, and without the key.
- **time:** just before, at and just after every TTL boundary with the short timers; timezone offsets.
- **change-requests:** requests in the old format still work; data created before a CR still reads and updates.
- Output: `redteam/findings/<date>-<area>.md` (`probe | expected (spec line) | got | severity`, a curl repro per
  FAIL, what could not be tested) and `redteam/findings/sent-secrets.txt`.

## Coordinator, after the attack

5. **Fix, confirm, report.** For every FAIL: add a regression test in `test/`, fix the code, rerun `make check` and
   `make redteam` until clean. Then **confirm with the attacker**: `./scripts/attack-sandbox.sh start <same area>`
   again (it keeps its probes and may find a way around the fix), `wait`, `collect`; repeat until it reports no new
   FAIL, at most 3 rounds (then list what is still open as unfixed). Never edit the attacker's probes to make them pass: if one is wrong against SPEC.md, log why in
   docs/DECISIONS.md and list it as an accepted item. Write `docs/REDTEAM.md`: date, attacker model, a table `probe | expected (SPEC line) | before | after`,
   anything you could not fix or chose to accept (with why), skipped probes, and the load numbers. Cite passing
   conformance probes as evidence in docs/SPEC-AUDIT.md, and downgrade any row a probe showed is not delivered.
6. Do not commit. Start your reply with the review flag
    (🔴 REVIEW CAREFULLY: the FAIL → fixed list, every accepted or unfixed item, and any expectation where you
    had to interpret the spec), then the summary, then the "Ready to commit" block with suggested message
    `test(redteam): <summary>`.
