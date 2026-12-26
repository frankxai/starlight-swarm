import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { compare } from '../src/detect.mts'
import { exercise, oracle, type Fixture } from './corpus.mts'

export function rate(n: number, total: number) {
  if (!total) return 'n/a'
  const z = 1.959963984540054
  const p = n / total
  const d = 1 + z * z / total
  const center = (p + z * z / (2 * total)) / d
  const delta = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total) / d
  const pct = (x: number) => (100 * Math.max(0, Math.min(1, x))).toFixed(1)
  return n + '/' + total + ' ' + pct(p) + '% [' + pct(center - delta) + ', ' + pct(center + delta) + ']'
}

export function evaluate(f: Fixture) {
  const base = exercise(f, 'base', true, true).summary
  const a = exercise(f, 'a', true, true).summary
  const b = exercise(f, 'b', true, true).summary
  const result = compare({ producer: [f.policy.id], consumer: ['consume'], graph: f.graph, base, a, b })
  const truth = !isDeepStrictEqual(oracle(f, false), oracle(f, true))
  assert.equal(truth, f.scenario === 'use', f.id + ' oracle disagrees with plan')
  return { id: f.id, indirect: f.depth > 0, truth, ...result }
}

export function score(rows: ReturnType<typeof evaluate>[]) {
  const methods = ['name-match', 'static-graph', 'raw-exec-trace', 'm3'] as const
  const indirect = rows.filter(r => r.truth && r.indirect)
  const clean = rows.filter(r => !r.truth)
  return methods.map(method => {
    const yes = rows.filter(r => r[method])
    const tp = yes.filter(r => r.truth).length
    const fp = yes.length - tp
    const fn = rows.length - clean.length - tp
    const tn = clean.length - fp
    const extra = rows.filter(r => method === 'm3' && r.fallback && !r.m3)
    const indirectTP = indirect.filter(r => r[method]).length
    return {
      method, tp, fp, fn, tn, recall: rate(indirectTP, indirect.length),
      alarms: rate(fp, clean.length), budget: rate(yes.length + extra.length, rows.length),
      includingFallback: rate(fp + extra.filter(r => !r.truth).length, clean.length),
      pass: indirectTP / indirect.length >= 0.8 && fp / clean.length <= 0.2
        && (yes.length + extra.length) / rows.length <= 0.25,
    }
  })
}
