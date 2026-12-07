# Evals (ground truth lives in `evals/ground-truth/`, which only the human creates)

Only a human adds or changes files here. Agents never write, relabel or generate anything under this folder
(`harness/rules/evals.md`).

- `clips/` - labelled webcam clips for the rep-counting and form evals, as described in SPEC.md section 8b.
- `coach/` - about 20 coach histories with expected recommendations, for AC-10.

Until these exist the matching requirements stay `needs-human-data` in `docs/SPEC-AUDIT.md`.
