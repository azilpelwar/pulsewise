---
description: "Pre-release checklist: spec audit, open change requests, checks, fresh-clone proof, secret scan, red team, docs"
---

# /release

Pre-release checklist. Stop and report at the first failure.
(Named `/release`, not `/ship`: Claude Code has a built-in `/ship`, and a built-in command shadows a project command
with the same name, so a project `/ship` silently never runs.)

0. Change requests: every `- [ ]` under `## CR integration` in docs/PLAN.md is ticked and its named test exists
   and passes (`grep -n -- '- \[ \] CR-' docs/PLAN.md` returns nothing). Any open item is a FAIL: list them with
   the slice each one waits for.
0b. Spec audit: `/spec-audit` ran after the last code change and `./scripts/spec-audit.sh --release` passes. Every
   spec requirement is `delivered` on real data, or is a gap the human accepted (`accepted:` in its row). Any other
   gap is a FAIL: do not soften it, list each one (`./scripts/spec-audit.sh --gaps`) and ask the human to deliver
   or accept it. Continue the remaining steps so the human gets the full picture in one reply.
1. `FORCE=1 CHECK_SCOPE=full make check` — green (every test, never the pass cache).
2. `make fresh-clone` — clones the repo into a temp dir, runs only `docker compose up`, and requires the exact health
   response from `harness.env` within `BOOT_TIMEOUT` (build included). This proves "starts with only docker compose
   up". If it fails, fix and repeat.
3. Secrets: `git grep -nIiE "(sk-|ghp_|AKIA|BEGIN .*PRIVATE KEY)"` returns nothing.
3a. Dependencies: `npm audit --omit=dev` (and `npm --prefix web audit --omit=dev`) has no open high or critical
   finding the human has not accepted in docs/DECISIONS.md. If it has, run `/deps` first.
3b. Red team: `docs/REDTEAM.md` is newer than the last code change, was written by the isolated attacker (it does
   not say "not isolated", or the human accepted that), and `make redteam` passes. If not, run `/redteam` first.
4. Docs: README quick start works when followed literally. `/docs` was run after the last code change.
5. Interventions: if `docs/harness/INTERVENTIONS.md` has no entries but the human stepped in during the build
   (pasted fix instructions, interrupted a run, fixed something by hand), list the ones you can see and ask
   whether to log them with `/intervention`.
Start the reply with the review flag at 🔴 REVIEW CAREFULLY, then **Not delivered** (the full
   `./scripts/spec-audit.sh --gaps` output, accepted gaps included and marked) before anything else, then the
   pass/fail of each item above, docs/REDTEAM.md accepted risks, and the README quick start (try it yourself).
   The release is not ready while any unaccepted gap remains, however green the checks are.
6. Do not commit or push. If `git status` is not clean, list the uncommitted files, give a suggested
   commit message, and ask the human to commit and push; `make fresh-clone` only tests committed code,
   so re-run step 2 after they commit. When clean, print the remote URL and the final commit hash.
