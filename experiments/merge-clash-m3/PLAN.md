# m3 experiment plan

Codex · 2026-12-26 · v1 · fixed before implementation, pending independent review  
Source: assigned m3 brief and its m1/m2 observations. The historical corpus is unavailable here.

## Decision

Can we spend fewer pair tests than a raw execution overlap screen while keeping most indirect clashes? Compare direct symbol use, bounded static reachability, observed call chains and observed value changes. Running every merged pair supplies the experimental oracle but would consume the entire budget in use.

## Fixed split

Two deterministic synthetic suites, 240 ordered producer/consumer pairs each. Development uses order processing (shipping default, cents, stock error, priority order, reservation mutation). Held-out uses telemetry (sample default, time units, range error, timestamp order, published state). Each has two data variants, zero to three unchanged wrappers and six cases per combination.

1. Changed boundary used by the consumer.
2. Equivalent refactor.
3. Same producer, unaffected input (the producer tests also cover an affected input).
4. Independent sibling.
5. Conditional call skipped at depth three, equivalent elsewhere.
6. Equivalent except at depth two in the second variant, where the consumer discards a changed result.

In the second variant the depth-three positive is absent from the consumer smoke test. At depth two omit one edge from static metadata to simulate dispatch. Check labels with a separate merged execution against the consumer's original result, including errors and visible state. Neither labels nor merged runs go to any detector. Freeze fixtures before measuring. Use only development for iteration. Run both splits after code freeze and publish misses without retuning.

## Measurements

- Direct name match uses the consumer's direct references. Static follows declared edges. Raw uses observed execution regardless of value. m3 requires a matching input with changed producer behavior on an observed consumer path. Static-only risks are tagged separately.
- Report TP, FP, FN, TN, indirect recall (confirmed indirect TP / indirect positives), false-alarm rate (FP / clean pairs) and budget (selected / all pairs). Charge fallbacks to budget, never credit them as confirmed detections. Also report false alarms if all suggestions go to testing. Use two-sided 95% Wilson intervals for proportions. Related synthetic variants limit interpretation.
- Compare the same base, producer and consumer smoke workloads with probes off and on, including probe installation and summary creation. Exclude fixture generation, merged oracle and pair matching. Each smoke test processes a 512-row JSON batch and calls the selected policy on its aggregate. Also time tiny pre-aggregated inputs to expose fixed probe costs. No sleeps or timing padding. Warm up twice, alternate order over nine paired passes, report medians and median paired percentage increase. Check identical visible outcomes.
- Pass marks on held-out point estimates are indirect recall ≥80%, false alarms ≤20%, pair budget ≤25%, batch instrumentation overhead ≤50%. Report any misses. A passing batch result makes no promise for tiny functions or real projects.

Run from this directory with Node 24. Use `node --test --test-concurrency=1` and `node bench/run.mts` (development alone with `--dev`).
