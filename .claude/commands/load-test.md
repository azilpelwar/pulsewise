---
description: "Adapt and run the k6 load test, verify data integrity, fix bottlenecks"
---

# /load-test

`make load` runs `load/bench.sh`: an isolated stack (its own Compose project and volume, loopback port
`BENCH_PORT` from `harness.env`), so the dev stack and its data are never touched and every run starts from the same seed.

1. Adapt `load/smoke.js` to this API: exercise the main read and write endpoints in proportion to realistic use
   (e.g. 70% reads, 30% writes), with exact `check`s on status and response shape, and one scenario where many VUs
   write to the SAME record (race detector). If the spec states a data volume or a latency target, write
   `load/seed.mjs`: it seeds that volume through the API at `SEED_URL` and writes ids and tokens to the fixture file
   path it is given (`smoke.js` reads it from `FIXTURE`). Otherwise `setup()` creates the data.
2. Write `load/verify.sql`: one `\echo == <check name>` line before each query, and each query returns ONLY
   violating rows (sum of transactions ≠ balance, negative values, duplicates, counters ≠ recount, oversell).
   `bench.sh` fails if any row comes back.
3. `make load`. Read the summary: p95 latency, error rate, failed checks. Thresholds: the spec's, else p95 < 500ms,
   errors < 1%. Results land in `load/results/latest.json` and `load/results/latest-verify.txt` (committed).
4. If anything fails: check missing indexes (`EXPLAIN ANALYZE`), pool exhaustion (leaked clients, pool size),
   N+1 queries, missing locks, rate limits that turn load into 429s. Fix, rerun, compare.
5. Record results (before/after numbers) in docs/ARCHITECTURE.md "Performance" section. Do not commit. Review flag: 🟡 SPOT-CHECK (p95, error rate, the `load/verify.sql` invariants and their result). End with the "Ready to commit" block, suggested message `perf: ...`.
