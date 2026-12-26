# What m3 caught and what it cost

Codex · 2026-12-26 · v1 · local measurements, awaiting Antigravity review

Sources are the [precommitted plan](PLAN.md) at `ffa0c95`, the [benchmark](bench/run.mts) and the [engine](src/detect.mts) frozen at `82ce662c327289776796a24b2e15bf6ee13d7a83`. The only plan edit after preregistration replaced a Markdown hard break with a blank line. No code or fixture changed between the two full runs.

From this directory on Node 24, run `node --test --test-concurrency=1` and `node bench/run.mts`. The measurements below used Node v24.16.0 on Windows x64. No install or service is required for the experiment.

## Decision

m3 met the four held-out point targets on both runs. It retained every indirect clash seen by the raw trace and cut the queue from 185 to 55 tests. Treat it as a way to prioritize tests. A quiet result cannot clear a merge.

## Counts per split

Both runs produced the following counts **separately** for 240 development pairs and 240 held-out pairs. The suites share a scenario grid, so identical counts are expected when each policy behaves as specified. These are implementations of the four rules on these fixtures. The historical m1/m2 numbers in the brief came from a different evaluation.

| Method | TP/FP/FN/TN | Indirect recall | False alarms | Pair tests |
|---|---|---|---|---|
| name-match | 10/40/30/160 | 0/30 0.0% [0.0, 11.4] | 40/200 20.0% [15.0, 26.1] | 50/240 20.8% [16.2, 26.4] |
| static-graph | 30/120/10/80 | 20/30 66.7% [48.8, 80.8] | 120/200 60.0% [53.1, 66.5] | 150/240 62.5% [56.2, 68.4] |
| raw-exec-trace | 35/150/5/50 | 25/30 83.3% [66.4, 92.7] | 150/200 75.0% [68.6, 80.5] | 185/240 77.1% [71.4, 81.9] |
| m3 | 35/5/5/195 | 25/30 83.3% [66.4, 92.7] | 5/200 2.5% [1.1, 5.7] | 55/240 22.9% [18.1, 28.6] |

TP, FP, FN and TN count confirmed predictions against the merged oracle. Each split has 10 direct positives, 30 indirect positives and 200 negatives. Brackets give two-sided 95% Wilson intervals in percent, using z = 1.959964. Related cases share policies and call shapes, so these intervals describe the counts and can overstate certainty about other projects. The recall interval crosses 80% and the budget interval crosses 25%.

- m3 confirmed 40 pairs. The 15 additional static suggestions covered five missed positives and ten clean pairs. Counting all suggestions as alarms gives 15/200, 7.5% [4.6, 12.0]. The budget charges every suggested pair once. It estimates the share of pairs sent for merged tests, excluding up-front branch runs.
- All five misses in each split were the second variant's three-wrapper calls omitted from the consumer smoke test. The separate oracle exercised them. The five false positives were discarded changes at depth two. Even a changed boundary can have no visible consequence downstream.
- None of the 40 independent sibling edits in either split triggered m3. Equivalent refactors and unaffected inputs also produced zero confirmed alarms. At depth two the consumer selected the final function at runtime, leaving static analysis without the last edge.

## Instrumentation time

| Split | Run | Input | Bare ms | Traced ms | Paired overhead |
|---|---|---|---|---|---|
| Development | First | batch | 50.25 | 71.62 | 59.60% |
| Development | First | tiny | 1.90 | 18.57 | 630.12% |
| Held-out | First | batch | 48.29 | 72.69 | 42.72% |
| Held-out | First | tiny | 0.75 | 13.70 | 1863.39% |
| Development | Rerun | batch | 57.70 | 81.72 | 58.23% |
| Development | Rerun | tiny | 2.34 | 16.76 | 780.77% |
| Held-out | Rerun | batch | 50.84 | 66.68 | 34.89% |
| Held-out | Rerun | tiny | 0.62 | 12.16 | 1534.20% |

Each pass runs 720 smoke workloads (base, A and B for each pair). Batch tests parse and group 512 rows, rank groups and call the policy on the aggregate. Tiny tests use the same aggregate precomputed. Times include registry setup, probe installation and summary capture. The harness checks visible results outside the timer. Fixture construction, comparisons, merged oracle and startup are excluded.

After two warm-ups the runner alternates which arm goes first over nine passes. It reports the median of each arm and the median of the nine paired percentage increases. Dividing the two arm medians can give a different percentage. The development batch exceeded 50% twice. Tiny inputs expose the fixed cost of snapshots and hashing. Do not extrapolate the held-out batch result to hot loops.

## Limits and next check

The held-out policies use a separate telemetry module and seed, with the same case mix as orders. This tests transfer across functions inside a synthetic design. It does not measure naturally occurring prevalence, independent repositories or broad language coverage. The historical raw-trace slowdown was not remeasured. Raw overlap here uses the same observed paths and ignores values.

The harness supplies changed export IDs, a graph, isolated synchronous modules and explicit state readers. It does not infer a graph from source or patch arbitrary ESM bindings. Missing dynamic edges can hide untested paths altogether. Unregistered intermediate calls can shorten a path. Unknown inputs, unsupported data and ambiguous outputs can leave only a static suggestion. Check incomplete traces separately. Object snapshots miss transient mutations, external writes and changes in object identity across separate snapshots. Review the [integration notes](README.md) before applying it elsewhere.

The next useful test is a locked set of real branch pairs with independently reviewed labels and measured test costs. Keep Antigravity's exact-head review separate from these local results.
