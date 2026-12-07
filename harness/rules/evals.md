---
description: Measuring whether model-backed features work on real input (CAP_LLM=yes or CAP_ML≠none)
alwaysApply: false
---

# Evals (only when `CAP_LLM=yes` or `CAP_ML` is not `none`)

Tests prove the code does what the agent assumed. Evals prove a model-backed feature works on real input. A
model-backed requirement is `delivered` only with a recent eval at or above its spec threshold.

## Ground truth belongs to the human
- Labelled examples live in `evals/ground-truth/<use>/` (inputs plus expected labels or grading rules). Only the
  human adds or changes them: `.claude/settings.json` denies agent edits there, like `test/human/`.
- **Never synthesise, generate, relabel or "fix" ground truth**, and never copy model output into it. If it does not
  exist yet, the requirement is `needs-human-data` in docs/SPEC-AUDIT.md (and a preflight / BLOCKERS item naming
  exactly what to provide: how many items, what format, where), not `delivered` and not a failure.
- Synthetic data is fine for unit tests of the code (`test/fixtures/`), never as eval evidence.

## Running
- `make eval` runs `evals/run.*` (or `npm run eval`): every use against its ground truth, with the live model or the
  real on-device model. Never part of `make check` or CI (slow, paid, or hardware-bound).
- Results go to `evals/results/<YYYY-MM-DD>-<use>.json` (committed): per-item outcome, aggregate metric, model or
  model-file version, prompt version, threshold, pass/fail. `docs/EVALS.md` keeps the latest summary table.
- Thresholds come from SPEC.md (an `NFR-n` or `LLM-n` / ML line: "≥ 90% correct on the labelled set"). No spec
  threshold → an open question, not a number the agent picks.

## No tuning to the test
- Change a prompt, threshold or model setting only for a reason that holds across the set; report the aggregate and
  the per-item diff in the reply. Never special-case an item, add its input to a prompt, or tune until one named
  item passes. Hold out part of the set (`evals/ground-truth/<use>/holdout/`) when the set is big enough, and report
  both numbers.
- A threshold change is a spec change: it needs the human (a DECISIONS entry they answered).
