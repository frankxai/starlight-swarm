import { corpus, type Policy } from './corpus.mts'

const telemetry: Policy[] = [
  { id: 'samples', apply: (r, _, edit) => ({ window: r.option ?? (edit ? 60 : 30) }),
    unaffected: r => { r.option = 15 } },
  { id: 'elapsed', apply: (r, _, edit) => edit ? r.amount / 1000 : r.amount,
    unaffected: r => { r.amount = 0 } },
  { id: 'range', apply(r, _, edit) {
    if (edit && r.amount > 4096) throw new RangeError('sensor overflow')
    return r.amount
  }, unaffected: r => { r.amount = 4096 } },
  { id: 'timestamps', apply(r, _, edit) {
    const sorted = r.ids.toSorted((a, b) => a - b)
    return edit ? sorted.slice(1).concat(sorted[0]) : sorted
  }, unaffected: r => { r.ids = [r.ids[0]] } },
  { id: 'publish', apply(r, events, edit) {
    if (r.amount > 0) events.push((edit ? 'peak:' : 'sum:') + r.amount)
    return true
  }, unaffected: r => { r.amount = 0 } },
]

export const heldOut = () => corpus(telemetry, 43)
