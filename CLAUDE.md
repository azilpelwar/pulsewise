# CLAUDE.md

AGENTS.md is the shared instruction file for every agent (Claude Code, Codex, Cursor). It's imported here,
along with all harness rules so they're always in context.

@AGENTS.md

## Rules (always loaded)

@harness/rules/00-core.md
@harness/rules/api-contract.md
@harness/rules/security.md
@harness/rules/correctness.md
@harness/rules/testing.md
@harness/rules/docs.md
@harness/rules/spec-safety.md
@harness/rules/ui.md
@harness/rules/design-system.md

## Claude Code specifics

- No spec yet: `/spec-draft "<idea>"` writes SPEC.md from `SPEC.template.md`. Each slice and screen is built from its
  story card in `docs/stories/` (written by `/spec-to-plan`).
- Workflows are slash commands in `.claude/commands/` (`/spec-to-plan`, `/scaffold`, `/slice <name>`, ...). Prefer them.
- When docs/PLAN.md's Parallel plan puts several slices or screens in one wave, build them with `/wave <n>`:
  one subagent per item, never more than `MAX_PARALLEL` (default 5) at once.
- If `docs/SCREENS.md` exists the project has a web UI in `web/`: build screens with `/ui-slice <screen>`.
- Run `/redteam` once after the core slices and again before `/release` (see `docs/harness/FAILURE-DRILL.md`).
- Run `/spec-audit` before `/release`: it checks every spec requirement against the running app on real data.
  Every reply lists what is not delivered right after the review flag.
- Subagent models: only the families in `MODEL_TIERS` (`harness.env`), at your tier or one below, with a full brief
  for a lighter one (`harness/rules/models.md`).
- Use the `reviewer` subagent (`.claude/agents/reviewer.md`) for an independent review after each slice.
- Never commit or push (`.claude/settings.json` denies it). End each finished step with the "Ready to commit" block.
- Auto mode (`/autopilot`, or `make auto` headless) is the exception: only when the human starts it, follow
  `harness/rules/auto-mode.md` (decide and log instead of asking, `product-owner` subagent for product questions,
  local checkpoint commits on an `auto/*` branch). It is not loaded otherwise.
- A Stop hook runs lint/typecheck/tests when you finish a turn. If it blocks you, fix the failures it reports.
