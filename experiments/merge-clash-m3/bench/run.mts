import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { corpus, exercise, orders, type Fixture } from './corpus.mts'
import { evaluate, score } from './metrics.mts'

const median = (ns: number[]) => ns.toSorted((a, b) => a - b)[Math.floor(ns.length / 2)]
function timing(fixtures: Fixture[], batch: boolean) {
  function run(enabled: boolean) {
    const outcomes = []
    const start = performance.now()
    for (const f of fixtures) {
      for (const revision of ['base', 'a', 'b'] as const) {
        outcomes.push(exercise(f, revision, enabled, batch).visible)
      }
    }
    return { ms: performance.now() - start, outcomes }
  }
  const bare = [], traced = [], increases = []
  for (let i = -2; i < 9; i++) {
    const first = run(i % 2 === 0)
    const second = run(i % 2 !== 0)
    const [off, on] = i % 2 === 0 ? [second, first] : [first, second]
    assert.deepEqual(on.outcomes, off.outcomes)
    if (i < 0) continue
    bare.push(off.ms)
    traced.push(on.ms)
    increases.push((on.ms / off.ms - 1) * 100)
  }
  const overhead = median(increases)
  console.log('| %s | %s | %s | %s% |', batch ? 'batch' : 'tiny',
    median(bare).toFixed(2), median(traced).toFixed(2), overhead.toFixed(2))
  return overhead
}

function report(name: string, fixtures: Fixture[]) {
  const rows = fixtures.map(evaluate)
  const results = score(rows)
  console.log('\n## ' + name)
  console.log('| Method | TP/FP/FN/TN | Indirect recall | False alarms | Pair tests |')
  console.log('|---|---|---|---|---|')
  for (const r of results) {
    console.log('| %s | %s | %s | %s | %s |', r.method, [r.tp, r.fp, r.fn, r.tn].join('/'),
      r.recall, r.alarms, r.budget)
  }
  const m3 = results.at(-1)!
  console.log('\nm3 false alarms including fallback: ' + m3.includingFallback)
  console.log('Fallback only: ' + rows.filter(r => r.fallback && !r.m3).length)
  console.log('Missed: ' + rows.filter(r => r.truth && !r.m3).map(r => r.id).join(', '))
  console.log('False positives: ' + rows.filter(r => !r.truth && r.m3).map(r => r.id).join(', '))
  console.log('\n| Workload | Bare ms | Traced ms | Paired overhead |\n|---|---|---|---|')
  const overhead = timing(fixtures, true)
  timing(fixtures, false)
  console.log('\n' + name + ' point estimates: ' + (m3.pass && overhead <= 50 ? 'PASS' : 'MISS'))
}

console.log(process.version, process.platform, process.arch)
report('Development', corpus(orders, 19))
if (!process.argv.includes('--dev')) {
  const { heldOut } = await import('./held-out.mts')
  report('Held-out', heldOut())
}
