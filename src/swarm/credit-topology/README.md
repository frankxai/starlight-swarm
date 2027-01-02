# Cloudflare + Supabase Startup-Credit Topology & Multi-Harness Surplus Router

Zero-dependency TypeScript module under `src/swarm/credit-topology/` implementing:

1. **Cloudflare + Supabase Startup-Credit Topology** (`topology.ts`) — explicit resource planes, per-service ceilings, soft-warn thresholds, hard-stop fail-closed money guards, and free-tier-first / startup-credit-second utilization routing with **zero unguarded spend**.
2. **Multi-Harness Surplus-Harvesting Router** (`surplus-router.ts`) — deterministic model/harness allocation across Claude (Fable/Sonnet/Opus), Codex, Antigravity Gemini, OpenCode TokenPass, OpenCode Go, and Cursor with Data Class 1 isolation, throttled window skipping (`>= 85%`), automatic surplus harvesting (`<= 36h` to reset & `< 70%` used), and strict **Maker != Checker** canonical family separation on `verify` tasks.
3. **Combined Dispatch Planner** (`index.ts`) — `planCreditAwareDispatch()` composes both guards fail-closed.

---

## Resource Planes

### Cloudflare (`provider: 'cloudflare'`)
| Plane ID | Service | Role | Workloads |
| --- | --- | --- | --- |
| `cf:workers-ai` | Workers AI | Edge decision & embedding inference | `edge-inference` |
| `cf:workflows` | Workflows | Durable multi-step cross-service execution | `durable-workflow`, `serverless-compute` |
| `cf:durable-objects` | Durable Objects | Stateful coordination, leases & DO SQLite | `stateful-coordination` |
| `cf:d1` | D1 | Edge relational SQLite | `edge-sql` |
| `cf:vectorize` | Vectorize | Low-latency edge vector search | `vector-search` |
| `cf:kv` | KV | Global edge key-value cache & config | `kv-cache` |
| `cf:browser-rendering` | Browser Rendering | Headless edge browser sessions | `browser-automation` |

### Supabase (`provider: 'supabase'`)
| Plane ID | Service | Role | Workloads |
| --- | --- | --- | --- |
| `sb:postgres` | Postgres | Authoritative transactional relational store | `relational-oltp`, `edge-sql` |
| `sb:pgvector-hnsw` | `pgvector` HNSW | High-recall semantic index with RLS coupling | `vector-search` |
| `sb:rls` | RLS | Row-Level Security multi-tenant policy plane | `tenant-isolation` |
| `sb:edge-functions` | Edge Functions | Deno serverless compute near Postgres | `serverless-compute` |
| `sb:storage` | Storage | RLS-scoped object & asset buckets | `object-storage` |

---

## Guardrail Invariants (Fail-Closed)

### Spend & Credit Topology
- **Free tier first:** requests covered by `freeTier.includedUnits - freeTier.usedUnits` at `$0` execute on `fundingSource: 'free-tier'` without drawing startup credits.
- **Unquantified overage refused:** if free-tier units are exhausted and `estimatedCostUsd === 0`, evaluation fails closed (`UNQUANTIFIED_OVERAGE` -> `human-gate`).
- **Soft warn vs hard stop:** projected spend at `>= softWarnRatio` emits warnings while permitting execution up to `floor(ceiling * hardStopRatio)`. Exceeding the service hard-stop or provider startup-credit pool hard-stop refuses (`human-gate`).
- **Zero unguarded spend:** `allowPaidOverage: true` is rejected fail-closed (`UNGUARDED_SPEND_BLOCKED`). Expired or timezone-less `expiresAtIso` credit pools fail closed (`CREDIT_POOL_EXPIRED`).
- **RLS pinning:** workloads with `requiresRls: true` route only to Supabase planes and require `sb:rls` to be enabled.

### Multi-Harness Surplus Router
- **Throttle skip:** any window with `usedPct >= 85` is skipped, even if its reset timer is `<= 36h`.
- **Surplus harvesting:** eligible windows with `hoursToReset <= 36` and `usedPct < 70` are prioritized ahead of non-surplus windows (ordered by urgency/soonest reset, headroom, and profile fit) so expiring weekly subscription capacity is never wasted.
- **Data Class 1 isolation:** `opencode-go/*` windows are unconditionally blocked on `dataClass: 1`. By default `opencode-tokenpass` is also excluded on `dataClass: 1`, keeping sensitive work strictly on paid direct subscription CLIs (`claude`, `codex`, `antigravity`, `cursor`).
- **Strict Maker != Checker on `verify`:** `tier: 'verify'` requires a resolvable `makerFamily`, `makerModel`, or `makerHarness` (missing identity fails closed with `MISSING_MAKER_IDENTITY`). Every candidate resolving to the same canonical family — including wrapped models such as `cursor/claude-sonnet-4-6` or `claude-fable-4-7` when maker is `anthropic` — is rejected.

---

## Usage

```ts
import {
  createDefaultHarnessCatalog,
  createDefaultStartupCreditTopology,
  planCreditAwareDispatch,
  routeTopologyWorkload,
  selectSurplusHarness,
} from './index';

const topology = createDefaultStartupCreditTopology({
  cloudflareCreditUsd: 500,
  supabaseCreditUsd: 300,
  cloudflareExpiresAtIso: '2027-06-30T23:59:59Z',
});

const placement = routeTopologyWorkload(topology, {
  workload: 'vector-search',
  estimatedUnits: 1_000,
  estimatedCostUsd: 0,
  requiresRls: true,
});

const windows = createDefaultHarnessCatalog();
const route = selectSurplusHarness(windows, {
  tier: 'verify',
  profile: 'coding',
  dataClass: 1,
  makerModel: 'claude-fable-4-7',
});

const combined = planCreditAwareDispatch({
  topology,
  workload: { workload: 'durable-workflow', estimatedUnits: 500, estimatedCostUsd: 0 },
  windows,
  route: { tier: 'ambitious', profile: 'reasoning', dataClass: 2 },
});
```

---

## Verification

```bash
npm run typecheck
node --test --import tsx src/swarm/credit-topology.test.ts
npm test
```
