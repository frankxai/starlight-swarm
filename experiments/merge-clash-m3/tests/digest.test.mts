import test from 'node:test'
import assert from 'node:assert/strict'
import { stamp } from '../src/digest.mts'

test('typed scalar encodings are distinct and stable', () => {
  const values = [NaN, -0, 0, '0', 0n, Infinity, -Infinity, undefined, null, false, 'NaN', 'undefined']
  assert.equal(new Set(values.map(x => stamp(x).digest)).size, values.length)
  assert.deepEqual(stamp(NaN), stamp(Number('no')))
  assert.match(stamp('private').digest, /^[0-9a-f]{32}$/)
  assert.notDeepEqual(stamp([,]), stamp([undefined]))
  assert.notDeepEqual(stamp({ x: undefined }), stamp({}))
})

test('key order is irrelevant, references and cycles survive', () => {
  const a: any = { z: 1 }
  a.a = a
  const b: any = {}
  b.a = b
  b.z = 1
  assert.deepEqual(stamp(a), stamp(b))
  assert.notDeepEqual(stamp(a), stamp({ a: '[Circular]', z: 1 }))
  assert.notDeepEqual(stamp([a, a]), stamp([a, b]))
})

test('Map and Set keep iteration order and support cycles', () => {
  const m = new Map()
  m.set({ b: 2, a: 1 }, new Set([m]))
  assert.deepEqual(stamp(m), stamp(structuredClone(m)))
  assert.notDeepEqual(stamp(new Set([1, 2])), stamp(new Set([2, 1])))
  assert.notDeepEqual(stamp(new Map([[1, 2]])), stamp(new Map([[2, 1]])))
  assert.notDeepEqual(stamp(new Map()), stamp(new Set()))
})

test('errors exclude stack noise and retain causes and types', () => {
  assert.deepEqual(stamp(new Error('x')), stamp(new Error('x')))
  assert.notDeepEqual(stamp(new Error('x')), stamp(new RangeError('x')))
  assert.notDeepEqual(stamp(new Error('x')), stamp(new Error('x', { cause: 1 })))
})

test('unsupported data is explicit and getters stay untouched', () => {
  let reads = 0
  assert.throws(() => stamp({ get x() { return ++reads } }), /Accessor/)
  assert.equal(reads, 0)
  for (const x of [Symbol(), () => 1, Promise.resolve(), new WeakSet(), new Proxy({}, {})]) {
    assert.throws(() => stamp(x), TypeError)
  }
})
