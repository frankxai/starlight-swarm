import { hash } from 'node:crypto'
import { types } from 'node:util'

export type Stamp = { shape: string, digest: string }

// Tagged tuples keep user data distinct from reference IDs and special numbers.
// Object keys are unordered. Array, Map and Set iteration order is observable.
export function stamp(value: unknown): Stamp {
  const seen = new Map<object, number>()
  function encode(x: unknown): unknown[] {
    if (x === null) return ['null']
    switch (typeof x) {
      case 'undefined': return ['undefined']
      case 'boolean': case 'string': return [typeof x, x]
      case 'number': return ['number', Object.is(x, -0) ? '-0' : String(x)]
      case 'bigint': return ['bigint', String(x)]
      case 'object': break
      default: throw new TypeError('Unsupported boundary type ' + typeof x)
    }
    if (types.isProxy(x)) throw new TypeError('Proxy boundary')
    if (seen.has(x)) return ['ref', seen.get(x)]
    seen.set(x, seen.size)
    const proto = Object.getPrototypeOf(x)
    if (proto === Map.prototype) {
      return ['map', Array.from(Map.prototype.entries.call(x), ([k, v]) => [encode(k), encode(v)])]
    }
    if (proto === Set.prototype) return ['set', Array.from(Set.prototype.values.call(x), encode)]
    if (proto === Date.prototype) return ['date', String(Date.prototype.getTime.call(x))]
    const error = types.isNativeError(x)
    const array = Array.isArray(x)
    if (!error && !array && proto !== Object.prototype && proto !== null) {
      throw new TypeError('Unsupported boundary object (synchronous data only)')
    }
    if (Object.getOwnPropertySymbols(x).length) throw new TypeError('Symbol key')
    const keys = new Set(Object.keys(x))
    if (error) {
      keys.delete('stack')
      for (const key of ['name', 'message', 'cause', 'errors', 'code']) {
        if (key in x) keys.add(key)
      }
    }
    const fields = [...keys].sort().map(key => {
      let owner = x
      while (!Object.hasOwn(owner, key)) owner = Object.getPrototypeOf(owner)
      const d = Object.getOwnPropertyDescriptor(owner, key)!
      if (!('value' in d)) throw new TypeError('Accessor boundary')
      return [key, encode(d.value)]
    })
    if (array) return ['array', x.length, fields]
    return [error ? 'error' : proto === null ? 'dictionary' : 'object', fields]
  }
  const tree = encode(value)
  return { shape: String(tree[0]), digest: hash('sha256', JSON.stringify(tree), 'hex').slice(0, 32) }
}
