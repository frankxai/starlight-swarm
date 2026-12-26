# m3 value-crossing experiment

Codex · 2026-12-26 · v1 · experimental, independent review pending

Run from `experiments/merge-clash-m3/` on Node 24. No package install, network, model or telemetry is used.

```sh
node --test --test-concurrency=1
node bench/run.mts
```

Use `node bench/run.mts --dev` while iterating. It skips importing the held-out module. See the [fixed plan](PLAN.md) and [full report](REPORT.md) for all four methods, Wilson intervals and both timing runs.

## Held-out result

| Measure | Rerun | 95% Wilson interval | Target |
|---|---|---|---|
| Indirect recall | 25/30 (83.3%) | 66.4–92.7% | ≥80% |
| Confirmed false alarms | 5/200 (2.5%) | 1.1–5.7% | ≤20% |
| Pair tests with fallback | 55/240 (22.9%) | 18.1–28.6% | ≤25% |
| Batch overhead | 50.84 to 66.68 ms, +34.89% paired | timing | ≤50% |

All four held-out point estimates passed. Across all pairs m3 had 35 true positives, 5 false positives, 5 misses and 195 true negatives. The 15 fallback suggestions included the five misses. Development batch overhead reached 58.23% on the rerun. Tiny held-out calls cost 1,534.20% more. Read these as synthetic workload results.

## Try a crossing

From this directory, paste the example into `node --input-type=module` on stdin or use the Node REPL with dynamic imports.

```js
const { instrument } = await import('./src/trace.mts')
const { detect } = await import('./src/detect.mts')
const graph = { display: ['adapter'], adapter: ['duration'] }
function capture(edited, consumer) {
  const api = {
    duration: seconds => edited ? 1000 * seconds : seconds,
    adapter: seconds => api.duration(seconds),
    display: seconds => String(api.adapter(seconds))
  }
  const root = consumer ? 'display' : 'duration'
  const summary = instrument(api, [root], graph, {}, ['duration'])
  api[root](3)
  return summary
}
console.log(detect({
  producer: ['duration'], consumer: ['display'], graph,
  base: capture(false, false), a: capture(true, false), b: capture(false, true)
}))
```

The example reports a changed return through `display → adapter → duration`. Give the base and producer branch A the same producer inputs. Exercise the edited consumer on branch B against the original producer. Each summary can be reused. For the other direction, swap producer and consumer roles and collect the corresponding evidence.

## Instrumentation contract

- Supply fresh mutable function registries with stable, qualified IDs. Route calls through registry entries and declare dependencies. The tracer wraps only roots and reachable exports. Include dynamically reached targets as roots too. Pass an optional fifth argument listing which exports need value snapshots. Other selected frames contribute only to the call chain.
- Use synchronous, deterministic functions on plain data. Pass optional pure state readers by export ID in argument four. The tracer compares arguments and watched state before and after the call, including on throws. It preserves the original return or throw. It stores a type tag and 128 bits of SHA-256 per snapshot. Summaries contain function names and fingerprints. Treat them as local data.
- Records sort enumerable string keys. Arrays, Maps and Sets retain observable iteration order. Cycles, aliases, dates and error details are supported. Error stacks, custom collection properties and most non-enumerable fields are outside the contract. Getters, proxies, promises and other unsupported inputs can produce `summary.incomplete`. Inspect it before relying on coverage. Memory grows with observed calls and snapshot size.
- `detect` compares the same producer and input across all three runs. B must agree with base, and A must differ in completion, value or state. A direct call or up to three unchanged wrappers qualifies. Missing or ambiguous evidence on declared paths yields `low-confidence-static-fallback`. Dynamic paths with no coverage or declaration remain invisible. A consumer may discard a changed value, so a finding calls for a pair test.

The [tests](tests/detect.test.mts) show mutation and throw handling. The [benchmark adapter](bench/corpus.mts) shows how the oracle and branch runs are separated.
