/**
 * index.ts — Public entry point for the zero-dependency Cloudflare + Supabase
 * startup-credit topology and multi-harness surplus-harvesting router.
 */

export {
  ALL_SERVICE_PLANE_IDS,
  ALL_TOPOLOGY_WORKLOADS,
  CANONICAL_PLANE_BINDINGS,
  CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
  createDefaultStartupCreditTopology,
  evaluateServiceSpend,
  fromMicroUsd,
  parseStrictIsoTimestamp,
  routeTopologyWorkload,
  summarizeTopologyBudget,
  toMicroUsd,
  type CloudProvider,
  type CloudflareServiceKind,
  type CreditPoolSnapshot,
  type FreeTierAllowance,
  type FundingSource,
  type RejectedPlaneCandidate,
  type ServiceBudgetSnapshot,
  type ServicePlaneId,
  type ServicePlaneSpec,
  type ServiceSpendEvaluation,
  type ServiceSpendRequest,
  type SpendGuardStatus,
  type StartupCreditPool,
  type StartupCreditTopology,
  type SupabaseServiceKind,
  type TopologyBudgetSummary,
  type TopologyEscalation,
  type TopologyPlacementDecision,
  type TopologyRefusalCode,
  type TopologyServiceKind,
  type TopologyWorkloadKind,
  type TopologyWorkloadRequest,
} from './topology';

export {
  createDefaultHarnessCatalog,
  DEFAULT_SURPLUS_MAX_HOURS_TO_RESET,
  DEFAULT_SURPLUS_MAX_USED_PCT,
  DEFAULT_THROTTLE_THRESHOLD_PCT,
  extractWindowFamilies,
  isOpencodeGoWindow,
  isSurplusWindow,
  MAX_SURPLUS_MAX_HOURS_TO_RESET,
  MAX_SURPLUS_MAX_USED_PCT,
  MAX_THROTTLE_THRESHOLD_PCT,
  normalizeModelFamily,
  selectSurplusHarness,
  SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION,
  type DataClass,
  type HarnessId,
  type HarnessQuotaWindow,
  type QuotaWindowKind,
  type SkippedWindowEntry,
  type SurplusRefusalCode,
  type SurplusRouteDecision,
  type SurplusRouteRequest,
  type SurplusRouterPolicy,
  type SurplusSkipCode,
  type TaskProfile,
  type TaskTier,
} from './surplus-router';

import {
  routeTopologyWorkload,
  type StartupCreditTopology,
  type TopologyPlacementDecision,
  type TopologyWorkloadRequest,
} from './topology';
import {
  selectSurplusHarness,
  type HarnessQuotaWindow,
  type SurplusRouteDecision,
  type SurplusRouteRequest,
  type SurplusRouterPolicy,
} from './surplus-router';

export const CREDIT_AWARE_DISPATCH_SCHEMA_VERSION =
  'starlight.credit-aware-dispatch.v1' as const;

export interface CreditAwareDispatchInput {
  topology: StartupCreditTopology;
  workload: TopologyWorkloadRequest;
  windows: readonly HarnessQuotaWindow[];
  route: SurplusRouteRequest;
  routerPolicy?: SurplusRouterPolicy;
}

export interface CreditAwareDispatchPlan {
  schema_version: typeof CREDIT_AWARE_DISPATCH_SCHEMA_VERSION;
  ok: boolean;
  escalation: 'autonomous' | 'founder-board' | 'human-gate';
  topologyDecision: TopologyPlacementDecision;
  harnessDecision: SurplusRouteDecision;
  summary: string;
}

/**
 * Plan a combined Cloudflare/Supabase infrastructure placement and multi-harness
 * surplus-harvesting dispatch. Fails closed if either guard refuses.
 */
export function planCreditAwareDispatch(
  input: CreditAwareDispatchInput,
  nowMs = Date.now(),
): CreditAwareDispatchPlan {
  const topologyDecision = routeTopologyWorkload(input.topology, input.workload, nowMs);
  const harnessDecision = selectSurplusHarness(input.windows, input.route, input.routerPolicy);

  if (topologyDecision.ok && harnessDecision.ok) {
    return {
      schema_version: CREDIT_AWARE_DISPATCH_SCHEMA_VERSION,
      ok: true,
      escalation: 'autonomous',
      topologyDecision,
      harnessDecision,
      summary: `Dispatch approved: infra=${topologyDecision.selectedServiceId} (${topologyDecision.fundingSource}), harness=${harnessDecision.selected.id} (${harnessDecision.canonicalFamily}${harnessDecision.surplusHarvested ? ', surplus-harvest' : ''}).`,
    };
  }

  const escalation =
    !topologyDecision.ok || (!harnessDecision.ok && harnessDecision.escalation === 'human-gate')
      ? 'human-gate'
      : 'founder-board';

  const reasons: string[] = [];
  if (!topologyDecision.ok) reasons.push(`infra:${topologyDecision.refusalCode ?? 'BLOCKED'}`);
  if (!harnessDecision.ok) reasons.push(`harness:${harnessDecision.refusalCode}`);

  return {
    schema_version: CREDIT_AWARE_DISPATCH_SCHEMA_VERSION,
    ok: false,
    escalation,
    topologyDecision,
    harnessDecision,
    summary: `Dispatch refused fail-closed (${reasons.join(', ')}) -> ${escalation}.`,
  };
}
