/**
 * topology.ts — Zero-dependency Cloudflare + Supabase startup-credit topology
 * and fail-closed budget guard (`starlight.cf-supabase-credit-topology.v1`).
 *
 * Models the explicit resource planes across Cloudflare (Workers AI, Workflows,
 * Durable Objects, D1, Vectorize, KV, Browser Rendering) and Supabase (Postgres,
 * pgvector HNSW, RLS, Edge Functions, Storage) with:
 *   - Per-service budget ceilings, soft-warn thresholds, and hard-stop guards
 *   - Provider-level startup-credit pools with strict ISO-8601 expiry checks
 *   - Free-tier-first, startup-credit-second routing
 *   - Fail-closed zero-unguarded-spend enforcement (never authorizes out-of-pocket spend)
 *
 * Pure TypeScript. Zero external dependencies. No network calls. No live spend authority.
 */

export const CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION =
  'starlight.cf-supabase-credit-topology.v1' as const;

export type CloudProvider = 'cloudflare' | 'supabase';

export type CloudflareServiceKind =
  | 'workers-ai'
  | 'workflows'
  | 'durable-objects'
  | 'd1'
  | 'vectorize'
  | 'kv'
  | 'browser-rendering';

export type SupabaseServiceKind =
  | 'postgres'
  | 'pgvector-hnsw'
  | 'rls'
  | 'edge-functions'
  | 'storage';

export type TopologyServiceKind = CloudflareServiceKind | SupabaseServiceKind;

export type ServicePlaneId =
  | 'cf:workers-ai'
  | 'cf:workflows'
  | 'cf:durable-objects'
  | 'cf:d1'
  | 'cf:vectorize'
  | 'cf:kv'
  | 'cf:browser-rendering'
  | 'sb:postgres'
  | 'sb:pgvector-hnsw'
  | 'sb:rls'
  | 'sb:edge-functions'
  | 'sb:storage';

export type TopologyWorkloadKind =
  | 'edge-inference'
  | 'durable-workflow'
  | 'stateful-coordination'
  | 'edge-sql'
  | 'relational-oltp'
  | 'vector-search'
  | 'kv-cache'
  | 'browser-automation'
  | 'tenant-isolation'
  | 'serverless-compute'
  | 'object-storage';

export type FundingSource = 'free-tier' | 'startup-credit' | 'none';
export type SpendGuardStatus = 'ok' | 'soft-warn' | 'hard-stop' | 'invalid';
export type TopologyEscalation = 'autonomous' | 'human-gate';

export type TopologyRefusalCode =
  | 'INVALID_INPUT'
  | 'UNKNOWN_SERVICE'
  | 'UNKNOWN_WORKLOAD'
  | 'SERVICE_DISABLED'
  | 'RLS_PLANE_UNAVAILABLE'
  | 'UNQUANTIFIED_OVERAGE'
  | 'SERVICE_BUDGET_HARD_STOP'
  | 'CREDIT_POOL_EXPIRED'
  | 'CREDIT_POOL_EXHAUSTED'
  | 'CREDIT_POOL_HARD_STOP'
  | 'UNGUARDED_SPEND_BLOCKED'
  | 'NO_ELIGIBLE_PLANE';

export interface FreeTierAllowance {
  /** Human-readable unit label (e.g. 'neurons', 'requests', 'rows', 'queries', 'minutes', 'gb'). */
  unitName: string;
  /** Included free-tier units for the active billing period. Must be finite >= 0. */
  includedUnits: number;
  /** Free-tier units already consumed in the active billing period. Must be finite >= 0. */
  usedUnits: number;
}

export interface ServicePlaneSpec {
  id: ServicePlaneId;
  provider: CloudProvider;
  service: TopologyServiceKind;
  role: string;
  supportedWorkloads: readonly TopologyWorkloadKind[];
  freeTier: FreeTierAllowance;
  /** Per-service startup-credit spending ceiling in USD. Must be finite >= 0. */
  budgetCeilingUsd: number;
  /** Current startup-credit spend accrued by this service in USD. Must be finite >= 0. */
  spentUsd: number;
  /** Ratio in (0, 1] at or above which soft warnings are emitted (default 0.75). */
  softWarnRatio: number;
  /** Ratio in (0, 1] above which spend is hard-stopped fail-closed (default 0.95). */
  hardStopRatio: number;
  /**
   * Out-of-pocket spend beyond free tier + startup credits is non-waivably blocked.
   * Present on the contract for explicitness; setting it true is rejected fail-closed.
   */
  allowPaidOverage?: boolean;
  enabled: boolean;
}

export interface StartupCreditPool {
  id: string;
  provider: CloudProvider;
  /** Total startup credits granted in USD. Must be finite >= 0. */
  allocatedUsd: number;
  /** Startup credits already consumed across this provider in USD. Must be finite >= 0. */
  spentUsd: number;
  /** Ratio in (0, 1] at or above which soft warnings are emitted (default 0.80). */
  softWarnRatio: number;
  /** Ratio in (0, 1] above which spend is hard-stopped fail-closed (default 0.95). */
  hardStopRatio: number;
  /** Strict ISO-8601 timestamp with explicit timezone (`Z` or `±HH:MM`), or null if non-expiring. */
  expiresAtIso: string | null;
  enabled: boolean;
}

export interface StartupCreditTopology {
  schema_version: typeof CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION;
  creditPools: Readonly<Record<CloudProvider, StartupCreditPool>>;
  planes: Readonly<Record<ServicePlaneId, ServicePlaneSpec>>;
}

export interface ServiceSpendRequest {
  serviceId: ServicePlaneId;
  /** Estimated resource units for free-tier check. Must be finite >= 0. */
  estimatedUnits: number;
  /** Estimated cost in USD if free-tier cannot cover the units. Must be finite >= 0. */
  estimatedCostUsd: number;
}

export interface ServiceSpendEvaluation {
  schema_version: typeof CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION;
  ok: boolean;
  serviceId: ServicePlaneId | null;
  provider: CloudProvider | null;
  status: SpendGuardStatus;
  fundingSource: FundingSource;
  escalation: TopologyEscalation;
  refusalCode?: TopologyRefusalCode;
  warnings: string[];
  reasons: string[];
  estimatedCostMicroUsd: number;
  remainingFreeTierUnits: number;
  remainingServiceBudgetUsd: number;
  remainingPoolCreditUsd: number;
  projectedServiceUtilization: number;
  projectedPoolUtilization: number;
}

export interface TopologyWorkloadRequest {
  workload: TopologyWorkloadKind;
  estimatedUnits: number;
  estimatedCostUsd: number;
  preferredProvider?: CloudProvider;
  /** When true, requires Supabase Row-Level Security enforcement (`sb:rls` enabled). */
  requiresRls?: boolean;
  /** When false, refuses cross-provider fallback even if the preferred provider is capped. Default true. */
  allowCrossProviderFallback?: boolean;
}

export interface RejectedPlaneCandidate {
  serviceId: ServicePlaneId;
  provider: CloudProvider;
  refusalCode: TopologyRefusalCode;
  reasons: string[];
}

export interface TopologyPlacementDecision {
  schema_version: typeof CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION;
  ok: boolean;
  workload: TopologyWorkloadKind | null;
  selectedServiceId: ServicePlaneId | null;
  selectedProvider: CloudProvider | null;
  fundingSource: FundingSource;
  status: SpendGuardStatus;
  escalation: TopologyEscalation;
  refusalCode?: TopologyRefusalCode;
  warnings: string[];
  rationale: string;
  rejectedCandidates: RejectedPlaneCandidate[];
}

export interface ServiceBudgetSnapshot {
  serviceId: ServicePlaneId;
  provider: CloudProvider;
  service: TopologyServiceKind;
  enabled: boolean;
  freeTierRemainingUnits: number;
  freeTierUtilization: number;
  budgetCeilingUsd: number;
  spentUsd: number;
  remainingBudgetUsd: number;
  budgetUtilization: number;
  status: SpendGuardStatus;
}

export interface CreditPoolSnapshot {
  id: string;
  provider: CloudProvider;
  enabled: boolean;
  expired: boolean;
  allocatedUsd: number;
  spentUsd: number;
  remainingUsd: number;
  utilization: number;
  status: SpendGuardStatus | 'expired';
}

export interface TopologyBudgetSummary {
  schema_version: typeof CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION;
  pools: Record<CloudProvider, CreditPoolSnapshot>;
  planes: Record<ServicePlaneId, ServiceBudgetSnapshot>;
  totalStartupCreditAllocatedUsd: number;
  totalStartupCreditSpentUsd: number;
  totalStartupCreditRemainingUsd: number;
  unguardedSpendPermitted: false;
}

export const ALL_SERVICE_PLANE_IDS: readonly ServicePlaneId[] = Object.freeze([
  'cf:workers-ai',
  'cf:workflows',
  'cf:durable-objects',
  'cf:d1',
  'cf:vectorize',
  'cf:kv',
  'cf:browser-rendering',
  'sb:postgres',
  'sb:pgvector-hnsw',
  'sb:rls',
  'sb:edge-functions',
  'sb:storage',
]);

export const ALL_TOPOLOGY_WORKLOADS: readonly TopologyWorkloadKind[] = Object.freeze([
  'edge-inference',
  'durable-workflow',
  'stateful-coordination',
  'edge-sql',
  'relational-oltp',
  'vector-search',
  'kv-cache',
  'browser-automation',
  'tenant-isolation',
  'serverless-compute',
  'object-storage',
]);

export const CANONICAL_PLANE_BINDINGS: Readonly<
  Record<ServicePlaneId, { readonly provider: CloudProvider; readonly service: TopologyServiceKind }>
> = Object.freeze({
  'cf:workers-ai': Object.freeze({ provider: 'cloudflare' as const, service: 'workers-ai' as const }),
  'cf:workflows': Object.freeze({ provider: 'cloudflare' as const, service: 'workflows' as const }),
  'cf:durable-objects': Object.freeze({ provider: 'cloudflare' as const, service: 'durable-objects' as const }),
  'cf:d1': Object.freeze({ provider: 'cloudflare' as const, service: 'd1' as const }),
  'cf:vectorize': Object.freeze({ provider: 'cloudflare' as const, service: 'vectorize' as const }),
  'cf:kv': Object.freeze({ provider: 'cloudflare' as const, service: 'kv' as const }),
  'cf:browser-rendering': Object.freeze({ provider: 'cloudflare' as const, service: 'browser-rendering' as const }),
  'sb:postgres': Object.freeze({ provider: 'supabase' as const, service: 'postgres' as const }),
  'sb:pgvector-hnsw': Object.freeze({ provider: 'supabase' as const, service: 'pgvector-hnsw' as const }),
  'sb:rls': Object.freeze({ provider: 'supabase' as const, service: 'rls' as const }),
  'sb:edge-functions': Object.freeze({ provider: 'supabase' as const, service: 'edge-functions' as const }),
  'sb:storage': Object.freeze({ provider: 'supabase' as const, service: 'storage' as const }),
});

const SERVICE_ID_SET = new Set<string>(ALL_SERVICE_PLANE_IDS);
const WORKLOAD_SET = new Set<string>(ALL_TOPOLOGY_WORKLOADS);
const STRICT_ISO_TZ_CAPTURE_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3})\d*)?(Z|([+-])(\d{2}):(\d{2}))$/;
const EXPIRY_PRIORITY_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;
const MICRO_USD_SCALE = 1_000_000;

/**
 * Strictly parse an ISO-8601 timestamp with explicit timezone (`Z` or `±HH:MM`) and
 * reject impossible calendar rollover dates (e.g. `2027-02-30T00:00:00Z`, `2027-04-31T00:00:00Z`).
 */
export function parseStrictIsoTimestamp(iso: string): number | null {
  if (typeof iso !== 'string') return null;
  const m = STRICT_ISO_TZ_CAPTURE_RE.exec(iso);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;

  const checkDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day ||
    checkDate.getUTCHours() !== hour ||
    checkDate.getUTCMinutes() !== minute ||
    checkDate.getUTCSeconds() !== second
  ) {
    return null;
  }

  let offsetMs = 0;
  if (m[8] !== 'Z') {
    const sign = m[9] === '+' ? 1 : -1;
    const tzHours = Number(m[10]);
    const tzMinutes = Number(m[11]);
    if (tzHours > 23 || tzMinutes > 59) return null;
    offsetMs = sign * (tzHours * 60 + tzMinutes) * 60 * 1000;
  }

  const utcMs = checkDate.getTime() - offsetMs;
  return Number.isFinite(utcMs) ? utcMs : null;
}

export function toMicroUsd(usd: number): number {
  return Math.round(usd * MICRO_USD_SCALE);
}

export function fromMicroUsd(microUsd: number): number {
  return Number((microUsd / MICRO_USD_SCALE).toFixed(6));
}

function isFiniteNonNegative(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isSafeNonNegativeUsd(v: unknown): v is number {
  return isFiniteNonNegative(v) && Number.isSafeInteger(Math.round(v * MICRO_USD_SCALE));
}

function isValidRatio(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1;
}

function validatePool(
  expectedProvider: CloudProvider,
  pool: StartupCreditPool | undefined,
  nowMs: number,
): { ok: true; remainingMicroUsd: number; hardStopMicroUsd: number; softWarnRatio: number; hardStopRatio: number; expiresMs: number } | { ok: false; code: TopologyRefusalCode; reason: string } {
  if (!pool || typeof pool !== 'object') {
    return { ok: false, code: 'INVALID_INPUT', reason: `Missing ${expectedProvider} startup-credit pool configuration.` };
  }
  if (pool.provider !== expectedProvider) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      reason: `Credit pool ${String(pool.id)} declares provider=${String(pool.provider)}, expected ${expectedProvider} (cross-provider credit drawing prohibited).`,
    };
  }
  if (!pool.enabled) {
    return { ok: false, code: 'CREDIT_POOL_EXHAUSTED', reason: `Credit pool ${pool.id} is disabled.` };
  }
  if (!isSafeNonNegativeUsd(pool.allocatedUsd) || !isSafeNonNegativeUsd(pool.spentUsd)) {
    return { ok: false, code: 'INVALID_INPUT', reason: `Credit pool ${pool.id} has non-finite, overflowing, or negative USD fields.` };
  }
  if (!isValidRatio(pool.softWarnRatio) || !isValidRatio(pool.hardStopRatio) || pool.softWarnRatio > pool.hardStopRatio) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      reason: `Credit pool ${pool.id} has invalid softWarnRatio/hardStopRatio (${String(pool.softWarnRatio)}/${String(pool.hardStopRatio)}).`,
    };
  }
  let expiresMs = Number.POSITIVE_INFINITY;
  if (pool.expiresAtIso !== null) {
    const parsed = parseStrictIsoTimestamp(pool.expiresAtIso);
    if (parsed === null) {
      return {
        ok: false,
        code: 'CREDIT_POOL_EXPIRED',
        reason: `Credit pool ${pool.id} has invalid, impossible-date, or timezone-less expiresAtIso (${String(pool.expiresAtIso)}).`,
      };
    }
    if (parsed <= nowMs) {
      return {
        ok: false,
        code: 'CREDIT_POOL_EXPIRED',
        reason: `Credit pool ${pool.id} expired at ${pool.expiresAtIso}.`,
      };
    }
    expiresMs = parsed;
  }

  const allocatedMicro = toMicroUsd(pool.allocatedUsd);
  const spentMicro = toMicroUsd(pool.spentUsd);
  const remainingMicro = Math.max(0, allocatedMicro - spentMicro);
  const hardStopMicro = Math.floor(allocatedMicro * pool.hardStopRatio);

  return {
    ok: true,
    remainingMicroUsd: remainingMicro,
    hardStopMicroUsd: hardStopMicro,
    softWarnRatio: pool.softWarnRatio,
    hardStopRatio: pool.hardStopRatio,
    expiresMs,
  };
}

function validateServicePlane(expectedId: ServicePlaneId, plane: ServicePlaneSpec | undefined): string[] {
  if (!plane || typeof plane !== 'object') return [`Service plane specification for ${expectedId} is missing.`];
  const binding = CANONICAL_PLANE_BINDINGS[expectedId];
  const errors: string[] = [];
  if (!SERVICE_ID_SET.has(plane.id) || plane.id !== expectedId) {
    errors.push(`Service plane key/id mismatch: slot=${expectedId}, plane.id=${String(plane.id)}.`);
  }
  if (plane.provider !== binding.provider) {
    errors.push(
      `Service plane ${expectedId} declares provider=${String(plane.provider)}, expected ${binding.provider} (provider isolation invariant).`,
    );
  }
  if (plane.service !== binding.service) {
    errors.push(
      `Service plane ${expectedId} declares service=${String(plane.service)}, expected ${binding.service}.`,
    );
  }
  if (!plane.freeTier || typeof plane.freeTier !== 'object') {
    errors.push(`Missing freeTier specification on ${expectedId}.`);
  } else {
    if (!isFiniteNonNegative(plane.freeTier.includedUnits)) {
      errors.push(`Invalid freeTier.includedUnits on ${expectedId}.`);
    }
    if (!isFiniteNonNegative(plane.freeTier.usedUnits)) {
      errors.push(`Invalid freeTier.usedUnits on ${expectedId}.`);
    }
  }
  if (!isSafeNonNegativeUsd(plane.budgetCeilingUsd)) {
    errors.push(`Invalid budgetCeilingUsd on ${expectedId}.`);
  }
  if (!isSafeNonNegativeUsd(plane.spentUsd)) {
    errors.push(`Invalid spentUsd on ${expectedId}.`);
  }
  if (!isValidRatio(plane.softWarnRatio) || !isValidRatio(plane.hardStopRatio) || plane.softWarnRatio > plane.hardStopRatio) {
    errors.push(
      `Invalid softWarnRatio/hardStopRatio on ${expectedId} (${String(plane.softWarnRatio)}/${String(plane.hardStopRatio)}).`,
    );
  }
  return errors;
}

/**
 * Create a baseline Cloudflare + Supabase startup-credit topology with all 12 explicit
 * resource planes, conservative per-service ceilings, soft-warn/hard-stop thresholds,
 * and zero unguarded spend.
 */
export function createDefaultStartupCreditTopology(options?: {
  cloudflareCreditUsd?: number;
  supabaseCreditUsd?: number;
  cloudflareExpiresAtIso?: string | null;
  supabaseExpiresAtIso?: string | null;
}): StartupCreditTopology {
  const cfAllocated = options?.cloudflareCreditUsd ?? 500;
  const sbAllocated = options?.supabaseCreditUsd ?? 300;
  const cfExpires = options?.cloudflareExpiresAtIso ?? null;
  const sbExpires = options?.supabaseExpiresAtIso ?? null;

  const creditPools: Record<CloudProvider, StartupCreditPool> = {
    cloudflare: {
      id: 'cf-startup-credits',
      provider: 'cloudflare',
      allocatedUsd: cfAllocated,
      spentUsd: 0,
      softWarnRatio: 0.8,
      hardStopRatio: 0.95,
      expiresAtIso: cfExpires,
      enabled: true,
    },
    supabase: {
      id: 'sb-startup-credits',
      provider: 'supabase',
      allocatedUsd: sbAllocated,
      spentUsd: 0,
      softWarnRatio: 0.8,
      hardStopRatio: 0.95,
      expiresAtIso: sbExpires,
      enabled: true,
    },
  };

  const planes: Record<ServicePlaneId, ServicePlaneSpec> = {
    'cf:workers-ai': {
      id: 'cf:workers-ai',
      provider: 'cloudflare',
      service: 'workers-ai',
      role: 'Edge decision & embedding inference (Workers AI neurons)',
      supportedWorkloads: ['edge-inference'],
      freeTier: { unitName: 'neurons', includedUnits: 10_000, usedUnits: 0 },
      budgetCeilingUsd: 120,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'cf:workflows': {
      id: 'cf:workflows',
      provider: 'cloudflare',
      service: 'workflows',
      role: 'Durable multi-step cross-service agent execution',
      supportedWorkloads: ['durable-workflow', 'serverless-compute'],
      freeTier: { unitName: 'step-invocations', includedUnits: 100_000, usedUnits: 0 },
      budgetCeilingUsd: 90,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'cf:durable-objects': {
      id: 'cf:durable-objects',
      provider: 'cloudflare',
      service: 'durable-objects',
      role: 'Stateful per-agent coordination, leases, and DO SQLite storage',
      supportedWorkloads: ['stateful-coordination'],
      freeTier: { unitName: 'requests', includedUnits: 100_000, usedUnits: 0 },
      budgetCeilingUsd: 80,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'cf:d1': {
      id: 'cf:d1',
      provider: 'cloudflare',
      service: 'd1',
      role: 'Edge relational SQLite database for low-latency reads/writes',
      supportedWorkloads: ['edge-sql'],
      freeTier: { unitName: 'rows-read', includedUnits: 5_000_000, usedUnits: 0 },
      budgetCeilingUsd: 40,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'cf:vectorize': {
      id: 'cf:vectorize',
      provider: 'cloudflare',
      service: 'vectorize',
      role: 'Edge vector index for low-latency approximate nearest-neighbor retrieval',
      supportedWorkloads: ['vector-search'],
      freeTier: { unitName: 'queried-dimensions', includedUnits: 30_000_000, usedUnits: 0 },
      budgetCeilingUsd: 50,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'cf:kv': {
      id: 'cf:kv',
      provider: 'cloudflare',
      service: 'kv',
      role: 'Globally replicated edge key-value cache and config plane',
      supportedWorkloads: ['kv-cache'],
      freeTier: { unitName: 'reads', includedUnits: 100_000, usedUnits: 0 },
      budgetCeilingUsd: 30,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'cf:browser-rendering': {
      id: 'cf:browser-rendering',
      provider: 'cloudflare',
      service: 'browser-rendering',
      role: 'Headless edge browser automation and visual capture sessions',
      supportedWorkloads: ['browser-automation'],
      freeTier: { unitName: 'browser-minutes', includedUnits: 10, usedUnits: 0 },
      budgetCeilingUsd: 60,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'sb:postgres': {
      id: 'sb:postgres',
      provider: 'supabase',
      service: 'postgres',
      role: 'Authoritative transactional Postgres relational plane',
      supportedWorkloads: ['relational-oltp', 'edge-sql'],
      freeTier: { unitName: 'db-mb', includedUnits: 500, usedUnits: 0 },
      budgetCeilingUsd: 100,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'sb:pgvector-hnsw': {
      id: 'sb:pgvector-hnsw',
      provider: 'supabase',
      service: 'pgvector-hnsw',
      role: 'High-recall pgvector HNSW semantic search coupled with Postgres RLS',
      supportedWorkloads: ['vector-search'],
      freeTier: { unitName: 'index-queries', includedUnits: 50_000, usedUnits: 0 },
      budgetCeilingUsd: 70,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'sb:rls': {
      id: 'sb:rls',
      provider: 'supabase',
      service: 'rls',
      role: 'Row-Level Security policy & multi-tenant data isolation plane',
      supportedWorkloads: ['tenant-isolation'],
      freeTier: { unitName: 'policy-checks', includedUnits: 1_000_000, usedUnits: 0 },
      budgetCeilingUsd: 25,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'sb:edge-functions': {
      id: 'sb:edge-functions',
      provider: 'supabase',
      service: 'edge-functions',
      role: 'Deno serverless functions co-located with Postgres and RLS context',
      supportedWorkloads: ['serverless-compute'],
      freeTier: { unitName: 'invocations', includedUnits: 500_000, usedUnits: 0 },
      budgetCeilingUsd: 55,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
    'sb:storage': {
      id: 'sb:storage',
      provider: 'supabase',
      service: 'storage',
      role: 'RLS-scoped object and media storage buckets',
      supportedWorkloads: ['object-storage'],
      freeTier: { unitName: 'storage-mb', includedUnits: 1_024, usedUnits: 0 },
      budgetCeilingUsd: 40,
      spentUsd: 0,
      softWarnRatio: 0.75,
      hardStopRatio: 0.95,
      allowPaidOverage: false,
      enabled: true,
    },
  };

  return {
    schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
    creditPools,
    planes,
  };
}

/**
 * Evaluate a spend/usage request against one explicit Cloudflare or Supabase service plane.
 *
 * Enforces:
 *   1. Free-tier utilization first ($0 spend when includedUnits cover the request)
 *   2. Non-waivable zero-unguarded-spend guard (`allowPaidOverage: true` is refused fail-closed)
 *   3. Per-service budget ceiling, soft-warn threshold, and hard-stop cutoff
 *   4. Provider startup-credit pool availability, strict expiry, soft-warn, and hard-stop cutoff
 */
export function evaluateServiceSpend(
  topology: StartupCreditTopology | null | undefined,
  request: ServiceSpendRequest | null | undefined,
  nowMs = Date.now(),
): ServiceSpendEvaluation {
  const failInvalid = (
    refusalCode: TopologyRefusalCode,
    reasons: string[],
    serviceId: ServicePlaneId | null = null,
    provider: CloudProvider | null = null,
  ): ServiceSpendEvaluation => ({
    schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
    ok: false,
    serviceId,
    provider,
    status: refusalCode === 'INVALID_INPUT' || refusalCode === 'UNKNOWN_SERVICE' ? 'invalid' : 'hard-stop',
    fundingSource: 'none',
    escalation: 'human-gate',
    refusalCode,
    warnings: [],
    reasons,
    estimatedCostMicroUsd: 0,
    remainingFreeTierUnits: 0,
    remainingServiceBudgetUsd: 0,
    remainingPoolCreditUsd: 0,
    projectedServiceUtilization: 1,
    projectedPoolUtilization: 1,
  });

  if (!topology || typeof topology !== 'object' || !topology.planes || !topology.creditPools) {
    return failInvalid('INVALID_INPUT', ['Topology object is missing planes or creditPools.']);
  }
  if (!request || typeof request !== 'object') {
    return failInvalid('INVALID_INPUT', ['Service spend request is missing.']);
  }
  if (!Number.isFinite(nowMs)) {
    return failInvalid('INVALID_INPUT', ['Evaluation timestamp nowMs must be finite.']);
  }
  if (!SERVICE_ID_SET.has(request.serviceId)) {
    return failInvalid('UNKNOWN_SERVICE', [`Unknown service plane: ${String(request.serviceId)}.`]);
  }
  if (!isFiniteNonNegative(request.estimatedUnits) || !isSafeNonNegativeUsd(request.estimatedCostUsd)) {
    return failInvalid(
      'INVALID_INPUT',
      [
        `Request estimatedUnits (${String(request.estimatedUnits)}) and estimatedCostUsd (${String(request.estimatedCostUsd)}) must be finite non-negative numbers.`,
      ],
      request.serviceId,
    );
  }

  const expectedProvider = CANONICAL_PLANE_BINDINGS[request.serviceId].provider;
  const plane = topology.planes[request.serviceId];
  const planeErrors = validateServicePlane(request.serviceId, plane);
  if (planeErrors.length > 0) {
    return failInvalid('INVALID_INPUT', planeErrors, request.serviceId, expectedProvider);
  }

  if (plane.allowPaidOverage === true) {
    return failInvalid(
      'UNGUARDED_SPEND_BLOCKED',
      [
        `Service ${plane.id} declared allowPaidOverage=true; unguarded out-of-pocket spend is prohibited (Doctrine 0 fail-closed).`,
      ],
      plane.id,
      expectedProvider,
    );
  }

  if (!plane.enabled) {
    return failInvalid('SERVICE_DISABLED', [`Service plane ${plane.id} is disabled.`], plane.id, expectedProvider);
  }

  const remainingFreeTierUnits = Math.max(0, plane.freeTier.includedUnits - plane.freeTier.usedUnits);
  const serviceCeilingMicro = toMicroUsd(plane.budgetCeilingUsd);
  const serviceSpentMicro = toMicroUsd(plane.spentUsd);
  const remainingServiceMicro = Math.max(0, serviceCeilingMicro - serviceSpentMicro);

  const pool = topology.creditPools[expectedProvider];
  const poolCheck = validatePool(expectedProvider, pool, nowMs);
  const remainingPoolMicro = poolCheck.ok ? poolCheck.remainingMicroUsd : 0;
  const poolAllocatedMicro =
    pool && pool.provider === expectedProvider && isSafeNonNegativeUsd(pool.allocatedUsd)
      ? toMicroUsd(pool.allocatedUsd)
      : 0;
  const poolSpentMicro =
    pool && pool.provider === expectedProvider && isSafeNonNegativeUsd(pool.spentUsd)
      ? toMicroUsd(pool.spentUsd)
      : 0;

  const currentServiceUtil =
    serviceCeilingMicro > 0 ? serviceSpentMicro / serviceCeilingMicro : serviceSpentMicro > 0 ? 1 : 0;
  const currentPoolUtil =
    poolAllocatedMicro > 0 ? poolSpentMicro / poolAllocatedMicro : poolSpentMicro > 0 ? 1 : 0;

  // Tier 1: Free-tier coverage (zero startup-credit or cash spend).
  // When requested units fit inside available free-tier headroom (including 0-unit probes
  // when free-tier headroom remains), the free-tier route is selected at $0 regardless of
  // whether the post-free fallback cost estimate is > 0.
  const coveredByFreeTier =
    (request.estimatedUnits === 0 && (request.estimatedCostUsd === 0 || remainingFreeTierUnits > 0)) ||
    (request.estimatedUnits > 0 && request.estimatedUnits <= remainingFreeTierUnits);
  if (coveredByFreeTier) {
    const projectedFreeUnits = plane.freeTier.usedUnits + request.estimatedUnits;
    const freeTierRatio =
      plane.freeTier.includedUnits > 0 ? projectedFreeUnits / plane.freeTier.includedUnits : 0;
    const warnings: string[] = [];
    if (plane.freeTier.includedUnits > 0 && freeTierRatio >= plane.softWarnRatio) {
      warnings.push(
        `${plane.id} free-tier utilization at ${(freeTierRatio * 100).toFixed(1)}% (${projectedFreeUnits}/${plane.freeTier.includedUnits} ${plane.freeTier.unitName}).`,
      );
    }
    return {
      schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
      ok: true,
      serviceId: plane.id,
      provider: plane.provider,
      status: warnings.length > 0 ? 'soft-warn' : 'ok',
      fundingSource: 'free-tier',
      escalation: 'autonomous',
      warnings,
      reasons: [
        `Covered by ${plane.id} free tier (${request.estimatedUnits} ${plane.freeTier.unitName} <= ${remainingFreeTierUnits} remaining).`,
      ],
      estimatedCostMicroUsd: 0,
      remainingFreeTierUnits: remainingFreeTierUnits - request.estimatedUnits,
      remainingServiceBudgetUsd: fromMicroUsd(remainingServiceMicro),
      remainingPoolCreditUsd: fromMicroUsd(remainingPoolMicro),
      projectedServiceUtilization: currentServiceUtil,
      projectedPoolUtilization: currentPoolUtil,
    };
  }

  // If free tier cannot cover the requested units, caller must quantify non-zero cost (no hidden unpriced overage).
  const costMicro = toMicroUsd(request.estimatedCostUsd);
  if (costMicro <= 0) {
    return {
      schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
      ok: false,
      serviceId: plane.id,
      provider: plane.provider,
      status: 'hard-stop',
      fundingSource: 'none',
      escalation: 'human-gate',
      refusalCode: 'UNQUANTIFIED_OVERAGE',
      warnings: [],
      reasons: [
        `${plane.id} free tier exhausted (${request.estimatedUnits} > ${remainingFreeTierUnits} ${plane.freeTier.unitName}) and estimatedCostUsd is 0; refusing unquantified overage spend fail-closed.`,
      ],
      estimatedCostMicroUsd: 0,
      remainingFreeTierUnits,
      remainingServiceBudgetUsd: fromMicroUsd(remainingServiceMicro),
      remainingPoolCreditUsd: fromMicroUsd(remainingPoolMicro),
      projectedServiceUtilization: currentServiceUtil,
      projectedPoolUtilization: currentPoolUtil,
    };
  }

  // Tier 2: Startup-credit pool + per-service budget ceiling checks
  const projectedServiceMicro = serviceSpentMicro + costMicro;
  const serviceHardStopMicro = Math.floor(serviceCeilingMicro * plane.hardStopRatio);
  const projectedServiceUtil =
    serviceCeilingMicro > 0 ? projectedServiceMicro / serviceCeilingMicro : Number.POSITIVE_INFINITY;

  if (serviceCeilingMicro === 0 || projectedServiceMicro > serviceHardStopMicro) {
    return {
      schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
      ok: false,
      serviceId: plane.id,
      provider: plane.provider,
      status: 'hard-stop',
      fundingSource: 'none',
      escalation: 'human-gate',
      refusalCode: 'SERVICE_BUDGET_HARD_STOP',
      warnings: [],
      reasons: [
        `${plane.id} projected spend $${fromMicroUsd(projectedServiceMicro)} exceeds hard-stop cap $${fromMicroUsd(serviceHardStopMicro)} (${(plane.hardStopRatio * 100).toFixed(0)}% of $${plane.budgetCeilingUsd} ceiling).`,
      ],
      estimatedCostMicroUsd: costMicro,
      remainingFreeTierUnits,
      remainingServiceBudgetUsd: fromMicroUsd(remainingServiceMicro),
      remainingPoolCreditUsd: fromMicroUsd(remainingPoolMicro),
      projectedServiceUtilization: Number.isFinite(projectedServiceUtil) ? projectedServiceUtil : 1,
      projectedPoolUtilization: currentPoolUtil,
    };
  }

  if (!poolCheck.ok) {
    return {
      schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
      ok: false,
      serviceId: plane.id,
      provider: plane.provider,
      status: poolCheck.code === 'INVALID_INPUT' ? 'invalid' : 'hard-stop',
      fundingSource: 'none',
      escalation: 'human-gate',
      refusalCode: poolCheck.code,
      warnings: [],
      reasons: [poolCheck.reason, 'Zero unguarded out-of-pocket spend permitted; escalate to human-gate.'],
      estimatedCostMicroUsd: costMicro,
      remainingFreeTierUnits,
      remainingServiceBudgetUsd: fromMicroUsd(remainingServiceMicro),
      remainingPoolCreditUsd: 0,
      projectedServiceUtilization: projectedServiceUtil,
      projectedPoolUtilization: 1,
    };
  }

  const projectedPoolMicro = poolSpentMicro + costMicro;
  const projectedPoolUtil =
    poolAllocatedMicro > 0 ? projectedPoolMicro / poolAllocatedMicro : Number.POSITIVE_INFINITY;

  if (costMicro > poolCheck.remainingMicroUsd) {
    return {
      schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
      ok: false,
      serviceId: plane.id,
      provider: plane.provider,
      status: 'hard-stop',
      fundingSource: 'none',
      escalation: 'human-gate',
      refusalCode: 'CREDIT_POOL_EXHAUSTED',
      warnings: [],
      reasons: [
        `${pool.id} remaining startup credits $${fromMicroUsd(poolCheck.remainingMicroUsd)} cannot cover $${fromMicroUsd(costMicro)}; unguarded cash overage blocked fail-closed.`,
      ],
      estimatedCostMicroUsd: costMicro,
      remainingFreeTierUnits,
      remainingServiceBudgetUsd: fromMicroUsd(remainingServiceMicro),
      remainingPoolCreditUsd: fromMicroUsd(poolCheck.remainingMicroUsd),
      projectedServiceUtilization: projectedServiceUtil,
      projectedPoolUtilization: Number.isFinite(projectedPoolUtil) ? projectedPoolUtil : 1,
    };
  }

  if (projectedPoolMicro > poolCheck.hardStopMicroUsd) {
    return {
      schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
      ok: false,
      serviceId: plane.id,
      provider: plane.provider,
      status: 'hard-stop',
      fundingSource: 'none',
      escalation: 'human-gate',
      refusalCode: 'CREDIT_POOL_HARD_STOP',
      warnings: [],
      reasons: [
        `${pool.id} projected spend $${fromMicroUsd(projectedPoolMicro)} exceeds credit pool hard-stop $${fromMicroUsd(poolCheck.hardStopMicroUsd)} (${(poolCheck.hardStopRatio * 100).toFixed(0)}% of $${pool.allocatedUsd}).`,
      ],
      estimatedCostMicroUsd: costMicro,
      remainingFreeTierUnits,
      remainingServiceBudgetUsd: fromMicroUsd(remainingServiceMicro),
      remainingPoolCreditUsd: fromMicroUsd(poolCheck.remainingMicroUsd),
      projectedServiceUtilization: projectedServiceUtil,
      projectedPoolUtilization: Number.isFinite(projectedPoolUtil) ? projectedPoolUtil : 1,
    };
  }

  const warnings: string[] = [];
  if (projectedServiceUtil >= plane.softWarnRatio) {
    warnings.push(
      `${plane.id} service budget soft-warn: ${(projectedServiceUtil * 100).toFixed(1)}% >= ${(plane.softWarnRatio * 100).toFixed(0)}% ceiling.`,
    );
  }
  if (projectedPoolUtil >= poolCheck.softWarnRatio) {
    warnings.push(
      `${pool.id} startup-credit pool soft-warn: ${(projectedPoolUtil * 100).toFixed(1)}% >= ${(poolCheck.softWarnRatio * 100).toFixed(0)}% allocation.`,
    );
  }

  return {
    schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
    ok: true,
    serviceId: plane.id,
    provider: plane.provider,
    status: warnings.length > 0 ? 'soft-warn' : 'ok',
    fundingSource: 'startup-credit',
    escalation: 'autonomous',
    warnings,
    reasons: [
      `Authorized $${fromMicroUsd(costMicro)} against ${pool.id} startup credits on ${plane.id} (service ${(projectedServiceUtil * 100).toFixed(1)}%, pool ${(projectedPoolUtil * 100).toFixed(1)}%).`,
    ],
    estimatedCostMicroUsd: costMicro,
    remainingFreeTierUnits,
    remainingServiceBudgetUsd: fromMicroUsd(Math.max(0, serviceCeilingMicro - projectedServiceMicro)),
    remainingPoolCreditUsd: fromMicroUsd(Math.max(0, poolAllocatedMicro - projectedPoolMicro)),
    projectedServiceUtilization: projectedServiceUtil,
    projectedPoolUtilization: projectedPoolUtil,
  };
}

/**
 * Route a workload across Cloudflare + Supabase resource planes using free-tier first,
 * then startup-credit pools (prioritizing healthy status, expiring-soonest valid credits,
 * and remaining headroom), failing closed whenever no guarded plane can host the workload.
 */
export function routeTopologyWorkload(
  topology: StartupCreditTopology | null | undefined,
  request: TopologyWorkloadRequest | null | undefined,
  nowMs = Date.now(),
): TopologyPlacementDecision {
  const fail = (
    refusalCode: TopologyRefusalCode,
    rationale: string,
    workload: TopologyWorkloadKind | null = null,
    rejectedCandidates: RejectedPlaneCandidate[] = [],
  ): TopologyPlacementDecision => ({
    schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
    ok: false,
    workload,
    selectedServiceId: null,
    selectedProvider: null,
    fundingSource: 'none',
    status: refusalCode === 'INVALID_INPUT' || refusalCode === 'UNKNOWN_WORKLOAD' ? 'invalid' : 'hard-stop',
    escalation: 'human-gate',
    refusalCode,
    warnings: [],
    rationale,
    rejectedCandidates,
  });

  if (!topology || typeof topology !== 'object' || !topology.planes || !topology.creditPools) {
    return fail('INVALID_INPUT', 'Topology object is missing planes or creditPools.');
  }
  if (!request || typeof request !== 'object') {
    return fail('INVALID_INPUT', 'Workload request is missing.');
  }
  if (!WORKLOAD_SET.has(request.workload)) {
    return fail('UNKNOWN_WORKLOAD', `Unknown topology workload: ${String(request.workload)}.`);
  }
  if (!isFiniteNonNegative(request.estimatedUnits) || !isSafeNonNegativeUsd(request.estimatedCostUsd)) {
    return fail(
      'INVALID_INPUT',
      `Workload estimatedUnits (${String(request.estimatedUnits)}) and estimatedCostUsd (${String(request.estimatedCostUsd)}) must be finite non-negative numbers.`,
      request.workload,
    );
  }
  if (
    request.preferredProvider !== undefined &&
    request.preferredProvider !== 'cloudflare' &&
    request.preferredProvider !== 'supabase'
  ) {
    return fail('INVALID_INPUT', `Unknown preferredProvider: ${String(request.preferredProvider)}.`, request.workload);
  }

  const requiresRls = request.requiresRls === true;
  const allowCrossProviderFallback = request.allowCrossProviderFallback ?? true;

  // If RLS tenant isolation is required, verify sb:rls plane is enabled and structurally valid.
  if (requiresRls) {
    const rlsPlane = topology.planes['sb:rls'];
    const rlsErrors = validateServicePlane('sb:rls', rlsPlane);
    if (rlsErrors.length > 0 || !rlsPlane.enabled) {
      return fail(
        'RLS_PLANE_UNAVAILABLE',
        `Workload ${request.workload} requires Supabase RLS, but sb:rls is unavailable or invalid.`,
        request.workload,
      );
    }
  }

  const candidateIds = ALL_SERVICE_PLANE_IDS.filter((id) => {
    const binding = CANONICAL_PLANE_BINDINGS[id];
    const plane = topology.planes[id];
    if (!plane || !Array.isArray(plane.supportedWorkloads)) return false;
    if (!plane.supportedWorkloads.includes(request.workload)) return false;
    if (requiresRls && binding.provider !== 'supabase') return false;
    if (!allowCrossProviderFallback && request.preferredProvider && binding.provider !== request.preferredProvider) {
      return false;
    }
    return true;
  });

  if (candidateIds.length === 0) {
    return fail(
      'NO_ELIGIBLE_PLANE',
      `No resource plane supports workload ${request.workload} under current provider/RLS constraints.`,
      request.workload,
    );
  }

  const rejectedCandidates: RejectedPlaneCandidate[] = [];
  const accepted: Array<{ serviceId: ServicePlaneId; provider: CloudProvider; evalResult: ServiceSpendEvaluation; expiresMs: number }> = [];

  for (const serviceId of candidateIds) {
    const binding = CANONICAL_PLANE_BINDINGS[serviceId];
    const evalResult = evaluateServiceSpend(
      topology,
      {
        serviceId,
        estimatedUnits: request.estimatedUnits,
        estimatedCostUsd: request.estimatedCostUsd,
      },
      nowMs,
    );

    if (!evalResult.ok) {
      rejectedCandidates.push({
        serviceId,
        provider: binding.provider,
        refusalCode: evalResult.refusalCode ?? 'NO_ELIGIBLE_PLANE',
        reasons: evalResult.reasons,
      });
      continue;
    }

    const pool = topology.creditPools[binding.provider];
    const parsedExpiry = pool?.expiresAtIso ? parseStrictIsoTimestamp(pool.expiresAtIso) : null;
    const expiresMs = parsedExpiry !== null ? parsedExpiry : Number.POSITIVE_INFINITY;
    accepted.push({ serviceId, provider: binding.provider, evalResult, expiresMs });
  }

  if (accepted.length === 0) {
    const primaryRefusal = rejectedCandidates[0]?.refusalCode ?? 'NO_ELIGIBLE_PLANE';
    return fail(
      primaryRefusal,
      `All candidate planes for ${request.workload} blocked fail-closed (${rejectedCandidates.map((r) => `${r.serviceId}:${r.refusalCode}`).join(', ')}).`,
      request.workload,
      rejectedCandidates,
    );
  }

  // Strict lexicographic ranking:
  //   1. Funding source: 'free-tier' ($0) ALWAYS outranks 'startup-credit' regardless of historical utilization
  //   2. Guard health: 'ok' outranks 'soft-warn'
  //   3. For startup credits: expiring-soonest (<= 21d) outranks longer-lived/non-expiring credits
  //   4. Caller preferredProvider tie-breaker
  //   5. Lower utilization (free-tier utilization for free-tier; projected service+pool utilization for credits)
  //   6. Deterministic serviceId code-unit order
  const compareCandidates = (
    a: { serviceId: ServicePlaneId; provider: CloudProvider; evalResult: ServiceSpendEvaluation; expiresMs: number },
    b: { serviceId: ServicePlaneId; provider: CloudProvider; evalResult: ServiceSpendEvaluation; expiresMs: number },
  ): number => {
    const fundRank = (f: FundingSource): number => (f === 'free-tier' ? 0 : f === 'startup-credit' ? 1 : 2);
    const fundDiff = fundRank(a.evalResult.fundingSource) - fundRank(b.evalResult.fundingSource);
    if (fundDiff !== 0) return fundDiff;

    const statusRank = (s: SpendGuardStatus): number => (s === 'ok' ? 0 : s === 'soft-warn' ? 1 : 2);
    const statusDiff = statusRank(a.evalResult.status) - statusRank(b.evalResult.status);
    if (statusDiff !== 0) return statusDiff;

    if (a.evalResult.fundingSource === 'startup-credit') {
      const aRem = Number.isFinite(a.expiresMs) ? Math.max(0, a.expiresMs - nowMs) : Number.POSITIVE_INFINITY;
      const bRem = Number.isFinite(b.expiresMs) ? Math.max(0, b.expiresMs - nowMs) : Number.POSITIVE_INFINITY;
      const aExpiring = aRem <= EXPIRY_PRIORITY_WINDOW_MS;
      const bExpiring = bRem <= EXPIRY_PRIORITY_WINDOW_MS;
      if (aExpiring !== bExpiring) return aExpiring ? -1 : 1;
      if (aExpiring && bExpiring && aRem !== bRem) return aRem - bRem;
    }

    if (request.preferredProvider) {
      const aPref = a.provider === request.preferredProvider ? 0 : 1;
      const bPref = b.provider === request.preferredProvider ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
    }

    const utilScore = (entry: { evalResult: ServiceSpendEvaluation }): number =>
      entry.evalResult.projectedServiceUtilization * 5 + entry.evalResult.projectedPoolUtilization * 3;
    const utilDiff = utilScore(a) - utilScore(b);
    if (utilDiff !== 0) return utilDiff;

    return a.serviceId < b.serviceId ? -1 : a.serviceId > b.serviceId ? 1 : 0;
  };

  accepted.sort(compareCandidates);

  const winner = accepted[0];
  return {
    schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
    ok: true,
    workload: request.workload,
    selectedServiceId: winner.serviceId,
    selectedProvider: winner.provider,
    fundingSource: winner.evalResult.fundingSource,
    status: winner.evalResult.status,
    escalation: 'autonomous',
    warnings: winner.evalResult.warnings,
    rationale: `Routed ${request.workload} to ${winner.serviceId} via ${winner.evalResult.fundingSource} (${winner.evalResult.status}).`,
    rejectedCandidates,
  };
}

/**
 * Produce a deterministic read-only budget & utilization summary across both providers
 * and all 12 Cloudflare + Supabase resource planes.
 */
export function summarizeTopologyBudget(
  topology: StartupCreditTopology,
  nowMs = Date.now(),
): TopologyBudgetSummary {
  const pools = {} as Record<CloudProvider, CreditPoolSnapshot>;
  let totalAllocatedMicro = 0;
  let totalSpentMicro = 0;

  for (const provider of ['cloudflare', 'supabase'] as const) {
    const pool = topology.creditPools[provider];
    const check = validatePool(provider, pool, nowMs);
    const providerMatches = pool?.provider === provider;
    const allocatedMicro = providerMatches && isSafeNonNegativeUsd(pool.allocatedUsd) ? toMicroUsd(pool.allocatedUsd) : 0;
    const spentMicro = providerMatches && isSafeNonNegativeUsd(pool.spentUsd) ? toMicroUsd(pool.spentUsd) : 0;
    const remainingMicro = Math.max(0, allocatedMicro - spentMicro);
    const util = allocatedMicro > 0 ? spentMicro / allocatedMicro : spentMicro > 0 ? 1 : 0;

    let status: CreditPoolSnapshot['status'] = 'ok';
    let expired = false;
    if (!check.ok) {
      if (check.code === 'CREDIT_POOL_EXPIRED') {
        status = 'expired';
        expired = true;
      } else if (check.code === 'INVALID_INPUT') {
        status = 'invalid';
      } else {
        status = 'hard-stop';
      }
    } else if (spentMicro >= check.hardStopMicroUsd || remainingMicro === 0) {
      status = 'hard-stop';
    } else if (util >= check.softWarnRatio) {
      status = 'soft-warn';
    }

    totalAllocatedMicro += allocatedMicro;
    totalSpentMicro += spentMicro;

    pools[provider] = {
      id: pool?.id ?? `${provider}-startup-credits`,
      provider,
      enabled: Boolean(pool?.enabled) && providerMatches,
      expired,
      allocatedUsd: fromMicroUsd(allocatedMicro),
      spentUsd: fromMicroUsd(spentMicro),
      remainingUsd: expired || !pool?.enabled || !providerMatches ? 0 : fromMicroUsd(remainingMicro),
      utilization: util,
      status,
    };
  }

  const planes = {} as Record<ServicePlaneId, ServiceBudgetSnapshot>;
  for (const serviceId of ALL_SERVICE_PLANE_IDS) {
    const binding = CANONICAL_PLANE_BINDINGS[serviceId];
    const plane = topology.planes[serviceId];
    const errs = validateServicePlane(serviceId, plane);
    const ceilingMicro = plane && isSafeNonNegativeUsd(plane.budgetCeilingUsd) ? toMicroUsd(plane.budgetCeilingUsd) : 0;
    const spentMicro = plane && isSafeNonNegativeUsd(plane.spentUsd) ? toMicroUsd(plane.spentUsd) : 0;
    const remainingMicro = Math.max(0, ceilingMicro - spentMicro);
    const budgetUtil = ceilingMicro > 0 ? spentMicro / ceilingMicro : spentMicro > 0 ? 1 : 0;
    const freeInc = plane?.freeTier && isFiniteNonNegative(plane.freeTier.includedUnits) ? plane.freeTier.includedUnits : 0;
    const freeUsed = plane?.freeTier && isFiniteNonNegative(plane.freeTier.usedUnits) ? plane.freeTier.usedUnits : 0;
    const freeUtil = freeInc > 0 ? freeUsed / freeInc : freeUsed > 0 ? 1 : 0;

    let status: SpendGuardStatus = 'ok';
    if (errs.length > 0 || plane?.allowPaidOverage === true) {
      status = 'invalid';
    } else if (!plane.enabled || spentMicro >= Math.floor(ceilingMicro * plane.hardStopRatio)) {
      status = 'hard-stop';
    } else if (budgetUtil >= plane.softWarnRatio) {
      status = 'soft-warn';
    }

    planes[serviceId] = {
      serviceId,
      provider: binding.provider,
      service: binding.service,
      enabled: Boolean(plane?.enabled) && errs.length === 0,
      freeTierRemainingUnits: Math.max(0, freeInc - freeUsed),
      freeTierUtilization: freeUtil,
      budgetCeilingUsd: fromMicroUsd(ceilingMicro),
      spentUsd: fromMicroUsd(spentMicro),
      remainingBudgetUsd: fromMicroUsd(remainingMicro),
      budgetUtilization: budgetUtil,
      status,
    };
  }

  return {
    schema_version: CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
    pools,
    planes,
    totalStartupCreditAllocatedUsd: fromMicroUsd(totalAllocatedMicro),
    totalStartupCreditSpentUsd: fromMicroUsd(totalSpentMicro),
    totalStartupCreditRemainingUsd: fromMicroUsd(
      toMicroUsd(pools.cloudflare.remainingUsd) + toMicroUsd(pools.supabase.remainingUsd),
    ),
    unguardedSpendPermitted: false,
  };
}
