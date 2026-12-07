---
description: Which model each subagent runs on, and how to brief a lighter one
alwaysApply: false
---

# Models for subagents

**Allowed models.** Only the families in `MODEL_TIERS` (`harness.env`), listed strongest first. Never run a task,
subagent, reviewer or headless session on a model outside that list, including smaller or faster models, even when
one would be cheaper. If the only way to run a task is a model outside the list, run it yourself instead.

**Who picks.** You, the coordinator (the main session, or the orchestrator in auto mode), choose the model for each
subagent when you launch it, by family alias (the Task/Agent tool's `model`). No model is fixed in harness files.
Your choice is one of:
- **Your own tier** (`inherit`): judgment-heavy work, where a miss costs more than the time saved:
  `reviewer` and the spec-conformance pass, `product-owner`, the plan and its review, a slice that touches auth,
  money, stock, holds, concurrency or expiry (any 🔴 step), and any task that was re-run because its first result
  failed the gate.
- **One tier below yours** (the next family in `MODEL_TIERS`): well-specified build work with a precise brief:
  writing the tests from the slice's test list, a migration, a module from its tests and interface, a screen from
  SCREENS.md plus its tests, docs sections.
- Never more than one tier below. If you are already on the lowest tier, subagents inherit your model.
If you cannot tell which tier you are on, use `inherit` for everything.

**Brief a lighter model fully.** A model one tier below gets everything it needs in the prompt, so it never guesses.
The story card (`docs/stories/`) already holds most of it: paste the relevant parts, not a summary.
1. Goal in one sentence, and the spec lines (SPEC.md line numbers, docs/API.md section) it implements.
2. The exact files it owns (create or edit) and "edit nothing else".
3. The interfaces it must match: exported names, argument and return types, error codes, route paths, copied in.
4. The acceptance criteria: the test file it must make pass, or the test list it must write, with exact status
   codes, field names and limits.
5. The commands it may run (its own component or unit tests only) and the ones it may not (`make`, API tests,
   migrations, docker, e2e, git).
6. What to report back: files changed, tests run and their result, every assumption about an interface.
A brief that fits a same-tier model in three lines still gets all six points for a lighter one.

**The gate does not change with the model.** Every subagent result gets the same return check and gate (`/slice`
step 5, `/wave` step 4) whatever model produced it. A result that fails the gate twice from a lighter model is
re-run at your own tier.
