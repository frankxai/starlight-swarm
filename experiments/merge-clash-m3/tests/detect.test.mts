import test from 'node:test'
import assert from 'node:assert/strict'
import { instrument, type Graph, type Functions } from '../src/trace.mts'
import { compare, detect, type Pair } from '../src/detect.mts'

type Policy = (x: any, log: string[]) => unknown
function pair(old: Policy, edit: Policy, depth = 1, input: any = 2, smoke = true): Pair {
  const graph: Graph = {}
  const path = ['consumer', ...Array.from({ length: depth }, (_, i) => 'wrap' + i), 'policy']
  function run(fn: Policy, consumer: boolean) {
    const log: string[] = []
    const modules: Functions = { policy: x => fn(x, log) }
    for (let i = 1; i < path.length; i++) {
      graph[path[i - 1]] = [path[i]]
      modules[path[i - 1]] = x => modules[path[i]](x)
    }
    const root = consumer ? 'consumer' : 'policy'
    const result = instrument(modules, [root], graph, { policy: () => log })
    if (!consumer || smoke) {
      try { modules[root](structuredClone(input)) } catch { /* recorded */ }
    }
    return result
  }
  return { producer: ['policy'], consumer: ['consumer'], graph,
    base: run(old, false), a: run(edit, false), b: run(old, true) }
}

for (const depth of [0, 1, 2, 3, 4]) {
  test('unit conversion through ' + depth + ' wrappers', () => {
    const p = pair(x => x, x => x * 1000, depth)
    assert.equal(compare(p).m3, depth <= 3)
    assert.equal(compare(p)['name-match'], depth === 0)
    if (depth <= 3) assert.equal(detect(p)[0].path.length, depth + 2)
  })
}

for (const [label, old, edit] of [
  ['default', x => x.limit ?? 1, x => x.limit ?? 2],
  ['return to throw', () => 1, () => { throw new Error('one') }],
  ['throw to return', () => { throw 'one' }, () => 'one'],
  ['error class', () => { throw new Error('one') }, () => { throw new RangeError('one') }],
  ['ordering', () => [1, 2], () => [2, 1]],
  ['mutation', x => { x.n = 1 }, x => { x.n = 2 }],
  ['state', (_, log) => { log.push('a') }, (_, log) => { log.push('b') }],
] as [string, Policy, Policy][]) {
  test('changed ' + label, () => assert.equal(compare(pair(old, edit, 3, {})).m3, true))
}

test('equivalent edit, sibling and unrelated changed input stay quiet', () => {
  const p = pair(x => x, x => x + 0)
  const other = pair(() => 0, () => 100, 1, 9)
  p.base.calls.push(...other.base.calls)
  p.a.calls.push(...other.a.calls)
  assert.deepEqual(detect(p), [])
  assert.deepEqual(detect({ ...p, producer: ['sibling'] }), [])
  assert.equal(compare(p)['raw-exec-trace'], true)
})

test('unexercised, mismatched and ambiguous evidence yields fallback only', () => {
  const cold = pair(() => 1, () => 2, 3, 0, false)
  const mismatch = pair(() => 1, () => 2)
  mismatch.a = pair(() => 1, () => 2, 1, 7).a
  const ambiguous = pair(() => 1, () => 2)
  ambiguous.base.calls.push(...ambiguous.a.calls)
  for (const p of [cold, mismatch, ambiguous]) {
    assert.deepEqual(detect(p).map(f => f.tag), ['low-confidence-static-fallback'])
    assert.equal(compare(p).m3, false)
  }
})

test('observed dynamic dispatch works without static edges', () => {
  const p = pair(() => 1, () => 2, 2)
  p.graph = {}
  assert.deepEqual(compare(p), { 'name-match': false, 'static-graph': false,
    'raw-exec-trace': true, m3: true, fallback: false })
})

test('one covered input does not hide a second uncovered input', () => {
  const p = pair(x => x, x => x)
  const second = pair(x => x, x => x, 1, 100)
  p.b.calls.push(...second.b.calls)
  assert.equal(compare(p).fallback, true)
  p.base.calls.push(...second.base.calls)
  p.a.calls.push(...second.a.calls)
  assert.deepEqual(detect(p), [])
  p.b.incomplete.push(['consumer', 'wrap0', 'policy'])
  assert.equal(compare(p).fallback, true)
})

test('inconsistent consumer outputs cannot prove a change', () => {
  const p = pair(() => 1, () => 2)
  p.b.calls.push(...pair(() => 3, () => 3).b.calls)
  assert.deepEqual(detect(p).map(f => f.tag), ['low-confidence-static-fallback'])
})

test('a producer call outside the edited consumer path does not count', () => {
  const p = pair(() => 1, () => 2)
  p.b = p.base
  assert.equal(compare(p).m3, false)
  assert.equal(compare(p)['raw-exec-trace'], false)
  assert.equal(compare(p).fallback, true)
})

test('only reachable functions wrapped, mutations and throws preserved, stack recovers', () => {
  const failure = new Error('failure')
  const sibling = () => 42
  const m: Functions = { root: x => m.child(x), sibling, child: x => { x.n++; throw failure } }
  const s = instrument(m, ['root'], { root: ['child'], child: ['root'] })
  assert.equal(m.sibling, sibling)
  const arg = { n: 1 }
  assert.throws(() => m.root(arg), e => e === failure)
  assert.equal(arg.n, 2)
  assert.ok(s.calls[0].mutation)
  assert.throws(() => m.child(arg))
  assert.deepEqual(s.calls.at(-1)?.path, ['child'])
  assert.throws(() => instrument(m, ['missing'], {}))
})

test('unsupported data cannot replace a return or fabricate a crossing', () => {
  const fn = () => 1
  const m: Functions = { root: () => fn }
  const s = instrument(m, ['root'], {})
  assert.equal(m.root(), fn)
  assert.deepEqual(s.incomplete, [['root']])
  assert.equal(s.calls.length, 0)
})
