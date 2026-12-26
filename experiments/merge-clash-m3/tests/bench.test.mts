import test from 'node:test'
import assert from 'node:assert/strict'
import { corpus, orders } from '../bench/corpus.mts'
import { rate, evaluate, score } from '../bench/metrics.mts'

test('Wilson endpoints and empty denominators', () => {
  assert.equal(rate(0, 10), '0/10 0.0% [0.0, 27.8]')
  assert.equal(rate(10, 10), '10/10 100.0% [72.2, 100.0]')
  assert.equal(rate(0, 0), 'n/a')
})

test('development oracle, method parity, misses and fallback accounting', () => {
  const rows = corpus(orders, 19).map(evaluate)
  assert.equal(new Set(rows.map(r => r.id)).size, 240)
  assert.equal(rows.filter(r => r.truth).length, 40)
  assert.equal(rows.filter(r => r.truth && r.indirect).length, 30)
  assert.ok(rows.every(r => !r.m3 || r['raw-exec-trace']))
  assert.ok(rows.filter(r => /sibling|unaffected|refactor/.test(r.id)).every(r => !r.m3))
  const results = score(rows)
  assert.equal(results.length, 4)
  for (const r of results) assert.equal(r.tp + r.fp + r.tn + r.fn, rows.length)
  const m3 = results.at(-1)!
  assert.equal(m3.budget, rate(rows.filter(r => r.m3 || r.fallback).length, rows.length))
  assert.ok(rows.some(r => r.fallback && !r.m3))
  assert.ok(rows.some(r => r.m3 && !r.truth))
})
