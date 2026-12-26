import { stamp, type Stamp } from './digest.mts'

export type Graph = Record<string, readonly string[]>
export type Functions = Record<string, (...args: any[]) => any>
export type Call = {
  path: string[]
  input: Stamp
  kind: 'return' | 'throw'
  output: Stamp
  mutation?: Stamp
  effect?: Stamp
}
export type Summary = { calls: Call[], incomplete: string[][] }

// Install on a fresh module registry before exercising it. Inter-module calls
// must go through the registry. Only explicit roots and dependencies are wrapped.
export function instrument(
  modules: Functions, roots: readonly string[], graph: Graph,
  watch: Record<string, () => unknown> = {},
  boundaries?: readonly string[],
): Summary {
  const selected = new Set(roots)
  for (const id of selected) {
    if (!Object.hasOwn(modules, id) || typeof modules[id] !== 'function') {
      throw new TypeError('Unknown module export ' + id)
    }
    if (Object.hasOwn(graph, id)) for (const dep of graph[id]) selected.add(dep)
  }
  const summary: Summary = { calls: [], incomplete: [] }
  const stack: string[] = []
  for (const id of selected) {
    const original = modules[id]
    // Keep intermediate frames for attribution without hashing forwarded values.
    if (boundaries && !boundaries.includes(id)) {
      modules[id] = function (this: unknown, ...args: unknown[]) {
        stack.push(id)
        try { return original.apply(this, args) } finally { stack.pop() }
      }
      continue
    }
    const read = Object.hasOwn(watch, id) ? watch[id] : undefined
    modules[id] = function (this: unknown, ...args: unknown[]) {
      stack.push(id)
      let input: Stamp | undefined
      let value: unknown
      let kind: Call['kind'] = 'return'
      const snapshot = () => stamp(read ? [args, read()] : args)
      try {
        try { input = snapshot() } catch { /* preserve the actual call */ }
        value = original.apply(this, args)
        return value
      } catch (error) {
        kind = 'throw'
        value = error
        throw error
      } finally {
        const path = stack.slice()
        stack.pop()
        try {
          if (!input) throw new TypeError('Missing input')
          const call: Call = { path, input, kind, output: stamp(value) }
          const after = snapshot()
          if (input.digest !== after.digest) {
            if (read) call.effect = after
            else call.mutation = after
          }
          summary.calls.push(call)
        } catch {
          summary.incomplete.push(path)
        }
      }
    }
  }
  return summary
}
