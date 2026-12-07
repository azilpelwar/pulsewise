---
description: "Attacker-style review with tests: ID tampering, mass assignment, injection, auth, feature-specific attacks"
---

# /security-audit

An attacker-style review with tests (assume real users will probe it). Checklists: `harness/rules/security.md` and
`harness/rules/abuse.md`. **The attack tests are written by a fresh-context subagent, not by you.** You built this
code; tests you write probe what you already thought of. You run the checks and fix what fails.

0. **Attack-test writer.** Launch a subagent (a family in `MODEL_TIERS`, at your tier: `harness/rules/models.md`)
   with a brief that holds only: "Read SPEC.md, harness/rules/security.md and harness/rules/abuse.md, then the code
   in src/ (and web/ if present). Write failing-if-vulnerable tests in test/security.test.ts and
   test/abuse.test.ts for every route and every capability block that applies, following the list below. Do not
   edit anything outside those two files and do not fix code. Return the list of tests with the SPEC.md line or
   rule each one checks." Give it steps 1 to 2c of this file. Do not pass it your plan, your summary of the
   code, docs/API.md or what you think is already safe. Run the `reviewer` subagent in parallel for an independent
   read of the code. If no subagent is available, write the tests yourself and say "not isolated" in the reply.

1. List every route with: auth required? ownership enforced in SQL? input schema strict? rate limited?
   Put the table in your reply.
2. For each route, try (by writing tests, not just reading code):
   - ID tampering: user B accesses user A's resource via path/query/body → must be 404.
   - Mass assignment: send `userId`, `role`, `balance`, `id` in the body → must be ignored or 400.
   - Bad input: huge strings, negative numbers, wrong types, invalid UUIDs, malformed JSON, empty body → 400, never 500.
   - Auth: missing token, garbage token, token signed with another secret, expired token → 401.
   - Injection: `' OR 1=1 --` in every string field and query param → treated as data.
2b. Abuse: for each block of `harness/rules/abuse.md` whose capability is on, and each AB-n in SPEC.md, a test that
   the limit holds (quota, scope guard, cost cap, enumeration resistance, per-account and per-IP limits).
2c. Feature-specific attacks: for each feature SPEC.md has (outbound URLs, signed webhooks, CSV export/import,
   file upload, user-presented tokens), write the tests listed in the "Feature-specific attacks" section of
   `harness/rules/security.md`. Add a test that the app's log output contains none of the secrets a request sent.
3. Check: no stack traces in 500 responses, pino redaction works, no secrets in repo
   (`git grep -nIiE "secret|password|api[_-]?key"` and review), `npm audit --omit=dev`.
   If `web/` exists, also check the UI against the Security section of `harness/rules/ui.md`: no
   `dangerouslySetInnerHTML`, user content rendered as text (add an e2e test that saves `<script>alert(1)</script>`
   as a name and sees it shown as text), no secrets in `web/dist` (`grep -rIiE "secret|password" web/dist`),
   401 logs the user out, `npm --prefix web audit --omit=dev`.
4. Run the writer's tests (`npx vitest run test/security.test.ts test/abuse.test.ts`), then fix every failure and
   every reviewer finding in the code. Never weaken or delete a writer's test to get green: if one contradicts
   SPEC.md, log why in docs/DECISIONS.md and list it in the reply. `make check` green.
5. Add a "Security" section to docs/ARCHITECTURE.md listing the protections. Do not commit. Review flag: 🔴 REVIEW CAREFULLY (the route table, every finding and its fix, anything left unfixed or accepted). End with the "Ready to commit" block, suggested message `fix(security): ...`. `/redteam` then attacks the running app from outside.
