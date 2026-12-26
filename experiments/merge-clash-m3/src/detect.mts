import type { Call, Graph, Summary } from './trace.mts'

export type Pair = {
  producer: readonly string[]
  consumer: readonly string[]
  graph: Graph
  base: Summary
  a: Summary
  b: Summary
}
export type Finding = {
  tag: 'value-crossing' | 'low-confidence-static-fallback'
  path: string[]
  reason: string
}

function boundary(c: Call) {
  return [c.kind, c.output.digest, c.mutation?.digest, c.effect?.digest].join('/')
}

// A changed wrapper is itself an endpoint. Only unchanged intermediates count.
function eligible(path: string[], pair: Pair) {
  return path.length >= 2 && path.length <= 5 && pair.consumer.includes(path[0])
    && pair.producer.includes(path.at(-1)!)
    && path.slice(1, -1).every(id => !pair.producer.includes(id) && !pair.consumer.includes(id))
}

export function staticPaths(pair: Pair): string[][] {
  const paths: string[][] = []
  function walk(path: string[]) {
    const id = path.at(-1)!
    if (eligible(path, pair)) paths.push(path)
    if (path.length >= 5 || !Object.hasOwn(pair.graph, id)) return
    for (const dep of pair.graph[id]) if (!path.includes(dep)) walk([...path, dep])
  }
  for (const id of pair.consumer) walk([id])
  return paths
}

function observedPath(stack: string[], pair: Pair) {
  const start = stack.findLastIndex((id, i) => i < stack.length - 1 && pair.consumer.includes(id))
  const path = stack.slice(start)
  return eligible(path, pair) ? path : undefined
}

function identity(call: Call) {
  return JSON.stringify([call.path.at(-1), call.input.digest])
}

// Keep ambiguous observations ambiguous even if a later call repeats a value.
function index(run: Summary) {
  const byInput = new Map<string, Call | null>()
  for (const call of run.calls) {
    const key = identity(call)
    const prior = byInput.get(key)
    if (prior === undefined) byInput.set(key, call)
    else if (prior && boundary(prior) !== boundary(call)) byInput.set(key, null)
  }
  return byInput
}

export function detect(pair: Pair): Finding[] {
  const declared = staticPaths(pair)
  const covered = new Set<string>()
  const gaps = new Set<string>()
  const findings = new Map<string, Finding>()
  const base = index(pair.base), a = index(pair.a), b = index(pair.b)
  for (const stack of pair.b.incomplete) {
    const path = observedPath(stack, pair)
    if (path) gaps.add(JSON.stringify(path))
  }
  for (const call of pair.b.calls) {
    const path = observedPath(call.path, pair)
    if (!path) continue
    const key = JSON.stringify(path)
    const input = identity(call)
    const before = base.get(input), after = a.get(input)
    if (!before || !after || !b.get(input) || boundary(before) !== boundary(call)) {
      gaps.add(key)
      continue
    }
    covered.add(key)
    if (boundary(before) !== boundary(after)) {
      const reason = before.kind !== after.kind ? 'completion changed'
        : before.output.digest !== after.output.digest ? call.kind + ' value changed'
        : 'argument or watched state changed'
      findings.set(key, { tag: 'value-crossing', path, reason })
    }
  }
  for (const path of declared) {
    const key = JSON.stringify(path)
    if (findings.has(key) || (covered.has(key) && !gaps.has(key))) continue
    findings.set(key, {
      tag: 'low-confidence-static-fallback', path,
      reason: 'Missing or ambiguous evidence for this declared path',
    })
  }
  return [...findings.values()]
}

export function compare(pair: Pair) {
  const findings = detect(pair)
  return {
    'name-match': pair.consumer.some(root => pair.producer.includes(root)
      || (Object.hasOwn(pair.graph, root) && pair.graph[root].some(id => pair.producer.includes(id)))),
    'static-graph': staticPaths(pair).length > 0,
    'raw-exec-trace': pair.b.calls.some(c => observedPath(c.path, pair))
      || pair.b.incomplete.some(path => observedPath(path, pair)),
    m3: findings.some(f => f.tag === 'value-crossing'),
    fallback: findings.some(f => f.tag === 'low-confidence-static-fallback'),
  }
}
