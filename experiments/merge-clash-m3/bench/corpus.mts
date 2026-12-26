import { instrument, type Functions, type Graph, type Summary } from '../src/trace.mts'

export type Request = { amount: number, ids: number[], option?: number, reserved?: number }
export type Policy = {
  id: string
  apply: (arg: Request, events: string[], edited: boolean) => unknown
  unaffected: (arg: Request) => void
}

export const orders: Policy[] = [
  { id: 'shipping', apply: (r, _, edit) => r.option ?? (edit ? 12 : 8),
    unaffected: r => { r.option = 5 } },
  { id: 'cents', apply: (r, _, edit) => edit ? r.amount * 100 : r.amount,
    unaffected: r => { r.amount = 0 } },
  { id: 'stock', apply(r, _, edit) {
    if (r.amount > 100) throw new RangeError(edit ? 'insufficient stock' : 'unavailable')
    return r.amount
  }, unaffected: r => { r.amount = 1 } },
  { id: 'priority', apply: (r, _, edit) => edit ? r.ids.toReversed() : r.ids.slice(),
    unaffected: r => { r.ids = r.ids.slice(0, 1) } },
  { id: 'reserve', apply(r, _, edit) { r.reserved = edit ? Math.min(20, r.amount) : r.amount },
    unaffected: r => { r.amount = 10 } },
]

const cases = ['use', 'refactor', 'unaffected', 'sibling', 'conditional', 'discard'] as const
export type Fixture = {
  id: string, policy: Policy, depth: number, variant: number,
  scenario: typeof cases[number], graph: Graph, chain: string[],
  payload: string, aggregate: Request
}

function aggregate(payload: string): Request {
  const rows: { id: number, amount: number, group: number }[] = JSON.parse(payload)
  const totals = new Map<number, number>()
  let amount = 0
  for (const row of rows) {
    if (!Number.isSafeInteger(row.amount)) throw new TypeError('Invalid amount')
    amount += row.amount
    totals.set(row.group, (totals.get(row.group) ?? 0) + row.amount)
  }
  const ids = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => id)
  return { amount, ids }
}

export function corpus(policies: Policy[], seed: number): Fixture[] {
  const all: Fixture[] = []
  for (const variant of [0, 1]) {
    const payload = JSON.stringify(Array.from({ length: 512 }, (_, id) => ({
      id, amount: (id * seed + variant) % 97 + 1, group: (id + seed) % (17 + variant),
    })))
    const precomputed = aggregate(payload)
    for (const policy of policies) for (const depth of [0, 1, 2, 3]) for (const scenario of cases) {
      const chain = ['consume', ...Array.from({ length: depth }, (_, i) => 'route' + i),
        scenario === 'sibling' ? 'sibling' : policy.id]
      const graph: Graph = {}
      for (let i = 1; i < chain.length; i++) {
        // The last call uses a runtime lookup at depth two.
        if (depth !== 2 || i !== chain.length - 1) graph[chain[i - 1]] = [chain[i]]
      }
      all.push({ id: [policy.id, variant, depth, scenario].join('/'), policy,
        depth, variant, scenario, graph, chain, payload, aggregate: precomputed })
    }
  }
  return all
}

export type Revision = 'base' | 'a' | 'b' | 'merged'
export function exercise(f: Fixture, revision: Revision, probes: boolean, batch: boolean) {
  const { policy, scenario, variant, depth, chain, graph } = f
  const consumer = revision === 'b' || revision === 'merged'
  const edited = revision === 'a' || revision === 'merged'
  const discard = scenario === 'discard' && depth === 2 && variant === 1
  const refactor = scenario === 'refactor' || scenario === 'conditional'
    || (scenario === 'discard' && !discard)
  const events: string[] = []
  const original = (r: Request) => policy.apply(r, events, false)
  const replacement = refactor ? (r: Request) => original(r)
    : (r: Request) => policy.apply(r, events, true)
  const modules: Functions = {
    [policy.id]: edited ? replacement : original,
    sibling: (r: Request) => r.ids.length,
  }
  for (let i = 0; i < chain.length - 1; i++) {
    modules[chain[i]] = (r: Request) => modules[chain[i + 1]](r)
  }
  const summary: Summary = probes
    ? instrument(modules, consumer ? ['consume', policy.id] : [policy.id], graph,
      { [policy.id]: () => events }, [policy.id])
    : { calls: [], incomplete: [] }

  const data = batch ? aggregate(f.payload) : f.aggregate
  function invoke(unaffected: boolean) {
    const arg: Request = { amount: data.amount, ids: data.ids.slice() }
    if (unaffected) policy.unaffected(arg)
    let outcome
    try {
      outcome = { value: modules[consumer ? 'consume' : policy.id](arg) }
    } catch (error) {
      if (!(error instanceof Error)) throw error
      outcome = { error: error.name, message: error.message }
    }
    return discard && consumer ? { ignored: true } : { outcome, arg, events: events.slice() }
  }
  const skipped = consumer && depth === 3 && (scenario === 'conditional'
    || (scenario === 'use' && variant === 1))
  const visible = []
  if (!skipped || revision === 'merged') {
    if (!consumer && scenario === 'unaffected') {
      visible.push(invoke(false))
      events.length = 0
    }
    visible.push(invoke(scenario === 'unaffected'))
  }
  return { visible, summary }
}

// The oracle has its own full-coverage consumer test, even on cold smoke paths.
export function oracle(f: Fixture, withEdit: boolean) {
  const clone = withEdit ? f : { ...f, policy: { ...f.policy,
    apply: (r: Request, events: string[]) => f.policy.apply(r, events, false) } }
  return exercise(clone, 'merged', false, true).visible
}
