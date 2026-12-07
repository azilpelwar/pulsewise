---
description: "Triage dependency updates and security alerts (Dependabot PRs, npm audit): patch what is safe, plan majors as stories"
argument-hint: "[package name or PR number, optional]"
---

# /deps

Arguments: $ARGUMENTS

Dependency updates arrive as Dependabot PRs, security alerts and `npm audit` findings. Each one is a code change
that can break the app, so it goes through the same gates as a slice. With arguments, handle only that package or
PR; otherwise triage everything open.

1. **Collect.** `make deps` (outdated packages and `npm audit --omit=dev`, for the API and `web/`). If the repo is on
   GitHub and `gh` works: open Dependabot PRs (`gh api "repos/{owner}/{repo}/pulls?state=open&per_page=100"`, author
   `dependabot[bot]`) and open alerts (`gh api "repos/{owner}/{repo}/dependabot/alerts?state=open&per_page=100"`).
   Without `gh` access, work from `make deps` and say so.
2. **Triage table** in the reply: `package | from → to | kind (security / patch / minor / major) | severity |
   runtime or dev | used by (API, web, build, tests) | action`. Read each package's release notes or changelog for
   the versions you skip over; a "minor" that changes behaviour the app relies on is treated as a major.
3. **Security and safe updates first, together.** Security fixes (any severity) and patch/minor updates of
   packages the triage found no breaking notes for: apply them in one change (`npm install <pkg>@<version>`, or
   `npm audit fix` without `--force`), lockfiles updated, then `FORCE=1 CHECK_SCOPE=full make check` (an install
   changes everything, so the full suite is the gate, plus `make e2e` if `web/` exists). Red: find the package
   that broke it, revert only that one, and move it to step 4. Suggested message `chore(deps): ...`.
4. **Majors and breaking updates get a story card**, never a drive-by: `docs/stories/ST-nn-deps-<package>.md`
   (format in `docs/stories/README.md`) with the migration steps from the upstream guide, the files they touch,
   criteria (the app's existing tests stay green, plus any new behaviour the upgrade needs), and a line in
   docs/PLAN.md. It is built later with `/slice` (or `/ui-slice` for UI packages), after the human agrees.
   - **Packages the harness itself provides config or code for** (the design kit's CSS framework, the test runners
     the check script calls, lint and format config) can only move together with the harness files that use them:
     check whether the harness version in `CHANGELOG.md` already targets the new major (the scaffold and
     `harness/design/` say which version they set up). If the harness is behind, the card says "needs a harness
     update first" and the human decides; do not rewrite `harness/` files from this command.
   - A major that a security alert needs (no fix on the current major): 🔴 flag it in the reply, write the card at
     once, and propose doing it next.
5. **Alerts you cannot fix now** (no patched version, or the fix is a major waiting on its card): list each with its
   severity, whether the vulnerable code path is reachable in this app (runtime vs dev-only, which feature uses it),
   and a proposed mitigation. Never dismiss or ignore a high or critical alert, and never add an `overrides` entry or
   an audit exception, without the human's yes in chat. Record each decision in docs/DECISIONS.md.
6. **Dependabot PRs.** You never merge or close them. For each one, say which of steps 3–5 covers it; once the human
   commits the step-3 change, the grouped PRs it covers can be closed by the human (Dependabot also closes PRs whose
   update landed).
7. Do not commit. Review flag: 🟡 SPOT-CHECK (the triage table and the lockfile diff size) for step 3 alone; 🔴 REVIEW
   CAREFULLY when a runtime package moved a major, an alert is left open, or an exception is proposed. End with the
   "Ready to commit" block.

Auto mode: steps 1–3 and the cards in step 4 run as usual; majors are built only when docs/PLAN.md schedules
their card, and open high or critical alerts are a blocker in `docs/auto/BLOCKERS.md`, never ignored.
