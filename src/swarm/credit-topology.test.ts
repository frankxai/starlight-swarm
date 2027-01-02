import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_SERVICE_PLANE_IDS,
  CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION,
  CREDIT_AWARE_DISPATCH_SCHEMA_VERSION,
  SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION,
  createDefaultHarnessCatalog,
  createDefaultStartupCreditTopology,
  evaluateServiceSpend,
  extractWindowFamilies,
  isOpencodeGoWindow,
  isSurplusWindow,
  normalizeModelFamily,
  parseStrictIsoTimestamp,
  planCreditAwareDispatch,
  routeTopologyWorkload,
  selectSurplusHarness,
  summarizeTopologyBudget,
  type HarnessQuotaWindow,
  type StartupCreditTopology,
} from './credit-topology/index';

const NOW_MS = Date.parse('2027-01-02T07:00:00Z');

function cloneTopology(base: StartupCreditTopology): StartupCreditTopology {
  return JSON.parse(JSON.stringify(base)) as StartupCreditTopology;
}

describe('cf-supabase startup-credit topology', () => {
  it('models all 7 Cloudflare and 5 Supabase explicit resource planes with zero unguarded spend', () => {
    const topo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 500,
      supabaseCreditUsd: 300,
      cloudflareExpiresAtIso: '2027-06-30T23:59:59Z',
      supabaseExpiresAtIso: '2027-12-31T23:59:59Z',
    });

    assert.equal(topo.schema_version, CLOUDFLARE_SUPABASE_TOPOLOGY_SCHEMA_VERSION);
    assert.equal(ALL_SERVICE_PLANE_IDS.length, 12);

    const expectedCloudflare = [
      'cf:workers-ai',
      'cf:workflows',
      'cf:durable-objects',
      'cf:d1',
      'cf:vectorize',
      'cf:kv',
      'cf:browser-rendering',
    ] as const;
    const expectedSupabase = [
      'sb:postgres',
      'sb:pgvector-hnsw',
      'sb:rls',
      'sb:edge-functions',
      'sb:storage',
    ] as const;

    for (const id of expectedCloudflare) {
      assert.equal(topo.planes[id].provider, 'cloudflare');
      assert.equal(topo.planes[id].allowPaidOverage, false);
    }
    for (const id of expectedSupabase) {
      assert.equal(topo.planes[id].provider, 'supabase');
      assert.equal(topo.planes[id].allowPaidOverage, false);
    }

    const summary = summarizeTopologyBudget(topo, NOW_MS);
    assert.equal(summary.unguardedSpendPermitted, false);
    assert.equal(summary.totalStartupCreditAllocatedUsd, 800);
    assert.equal(summary.totalStartupCreditRemainingUsd, 800);
    assert.equal(summary.pools.cloudflare.status, 'ok');
    assert.equal(summary.pools.supabase.status, 'ok');
  });

  it('routes free-tier traffic at $0 before drawing startup credits and emits soft-warn near free-tier saturation', () => {
    const topo = createDefaultStartupCreditTopology();
    topo.planes['cf:workers-ai'].freeTier.usedUnits = 7_000;

    // 1,000 neurons fits in remaining 3,000 -> 80% >= 75% soft-warn, still free-tier & ok
    const evalFree = evaluateServiceSpend(
      topo,
      { serviceId: 'cf:workers-ai', estimatedUnits: 1_000, estimatedCostUsd: 0 },
      NOW_MS,
    );
    assert.equal(evalFree.ok, true);
    assert.equal(evalFree.fundingSource, 'free-tier');
    assert.equal(evalFree.status, 'soft-warn');
    assert.equal(evalFree.escalation, 'autonomous');
    assert.equal(evalFree.estimatedCostMicroUsd, 0);
    assert.equal(evalFree.remainingFreeTierUnits, 2_000);
    assert.ok(evalFree.warnings.some((w) => /free-tier utilization/i.test(w)));

    // Exceeding free tier with $0 estimated cost fails closed as UNQUANTIFIED_OVERAGE
    const unquantified = evaluateServiceSpend(
      topo,
      { serviceId: 'cf:workers-ai', estimatedUnits: 5_000, estimatedCostUsd: 0 },
      NOW_MS,
    );
    assert.equal(unquantified.ok, false);
    assert.equal(unquantified.refusalCode, 'UNQUANTIFIED_OVERAGE');
    assert.equal(unquantified.escalation, 'human-gate');
    assert.equal(unquantified.fundingSource, 'none');
  });

  it('enforces per-service soft-warn thresholds and hard-stop budget caps fail-closed', () => {
    const topo = createDefaultStartupCreditTopology({ cloudflareCreditUsd: 500 });
    // cf:browser-rendering ceiling is $60, softWarnRatio 0.75 ($45), hardStopRatio 0.95 ($57)
    topo.planes['cf:browser-rendering'].freeTier.usedUnits = 10; // free tier exhausted
    topo.planes['cf:browser-rendering'].spentUsd = 44;

    // $44 + $5 = $49 -> 81.7% (soft-warn, still <= $57 hard-stop)
    const soft = evaluateServiceSpend(
      topo,
      { serviceId: 'cf:browser-rendering', estimatedUnits: 20, estimatedCostUsd: 5 },
      NOW_MS,
    );
    assert.equal(soft.ok, true);
    assert.equal(soft.fundingSource, 'startup-credit');
    assert.equal(soft.status, 'soft-warn');
    assert.ok(soft.warnings.some((w) => /service budget soft-warn/i.test(w)));
    assert.equal(soft.remainingServiceBudgetUsd, 11);

    // $44 + $14 = $58 > $57 hard-stop -> blocked fail-closed to human-gate
    const blocked = evaluateServiceSpend(
      topo,
      { serviceId: 'cf:browser-rendering', estimatedUnits: 50, estimatedCostUsd: 14 },
      NOW_MS,
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, 'hard-stop');
    assert.equal(blocked.refusalCode, 'SERVICE_BUDGET_HARD_STOP');
    assert.equal(blocked.escalation, 'human-gate');
    assert.equal(blocked.fundingSource, 'none');
  });

  it('blocks unguarded paid overage, exhausted/hard-stopped pools, and expired or timezone-less credit pools', () => {
    // 1. allowPaidOverage=true is rejected fail-closed (Doctrine 0)
    const overageTopo = createDefaultStartupCreditTopology();
    overageTopo.planes['sb:postgres'].allowPaidOverage = true;
    const overageRes = evaluateServiceSpend(
      overageTopo,
      { serviceId: 'sb:postgres', estimatedUnits: 10, estimatedCostUsd: 0 },
      NOW_MS,
    );
    assert.equal(overageRes.ok, false);
    assert.equal(overageRes.refusalCode, 'UNGUARDED_SPEND_BLOCKED');
    assert.equal(overageRes.escalation, 'human-gate');

    // 2. Provider credit pool exhausted -> zero unguarded cash spend
    const lowCreditTopo = createDefaultStartupCreditTopology({ supabaseCreditUsd: 10 });
    lowCreditTopo.creditPools.supabase.spentUsd = 8;
    lowCreditTopo.planes['sb:postgres'].freeTier.usedUnits = 500;
    const exhausted = evaluateServiceSpend(
      lowCreditTopo,
      { serviceId: 'sb:postgres', estimatedUnits: 50, estimatedCostUsd: 5 },
      NOW_MS,
    );
    assert.equal(exhausted.ok, false);
    assert.equal(exhausted.refusalCode, 'CREDIT_POOL_EXHAUSTED');
    assert.equal(exhausted.escalation, 'human-gate');

    // 3. Provider credit pool hard-stop (95% of $100 = $95)
    const hardStopPoolTopo = createDefaultStartupCreditTopology({ supabaseCreditUsd: 100 });
    hardStopPoolTopo.creditPools.supabase.spentUsd = 90;
    hardStopPoolTopo.planes['sb:storage'].freeTier.usedUnits = 1_024;
    const poolHardStop = evaluateServiceSpend(
      hardStopPoolTopo,
      { serviceId: 'sb:storage', estimatedUnits: 100, estimatedCostUsd: 6 },
      NOW_MS,
    );
    assert.equal(poolHardStop.ok, false);
    assert.equal(poolHardStop.refusalCode, 'CREDIT_POOL_HARD_STOP');
    assert.equal(poolHardStop.escalation, 'human-gate');

    // 4. Expired or timezone-less credit pool fails closed
    for (const badExpiry of ['2027-01-01T23:59:59Z', '2027-06-01T00:00:00', 'not-a-date']) {
      const expTopo = createDefaultStartupCreditTopology({
        cloudflareCreditUsd: 500,
        cloudflareExpiresAtIso: badExpiry,
      });
      expTopo.planes['cf:d1'].freeTier.usedUnits = 5_000_000;
      const res = evaluateServiceSpend(
        expTopo,
        { serviceId: 'cf:d1', estimatedUnits: 100_000, estimatedCostUsd: 2 },
        NOW_MS,
      );
      assert.equal(res.ok, false);
      assert.equal(res.refusalCode, 'CREDIT_POOL_EXPIRED');
      assert.equal(res.escalation, 'human-gate');
    }
  });

  it('routes overlapping workloads with free-tier preference, RLS pinning, expiring-credit priority, and fail-closed fallback', () => {
    const topo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 500,
      supabaseCreditUsd: 300,
      cloudflareExpiresAtIso: '2027-01-12T00:00:00Z', // expiring in 10 days (within 21-day window)
      supabaseExpiresAtIso: '2027-12-31T00:00:00Z',
    });

    // Vector search with requiresRls=true MUST stay on Supabase pgvector-hnsw
    const rlsVector = routeTopologyWorkload(
      topo,
      { workload: 'vector-search', estimatedUnits: 1_000, estimatedCostUsd: 0, requiresRls: true },
      NOW_MS,
    );
    assert.equal(rlsVector.ok, true);
    assert.equal(rlsVector.selectedServiceId, 'sb:pgvector-hnsw');
    assert.equal(rlsVector.selectedProvider, 'supabase');
    assert.equal(rlsVector.fundingSource, 'free-tier');

    // Disabling sb:rls causes requiresRls=true to fail closed even when cf:vectorize is healthy
    const noRlsTopo = cloneTopology(topo);
    noRlsTopo.planes['sb:rls'].enabled = false;
    const blockedRls = routeTopologyWorkload(
      noRlsTopo,
      { workload: 'vector-search', estimatedUnits: 1_000, estimatedCostUsd: 0, requiresRls: true },
      NOW_MS,
    );
    assert.equal(blockedRls.ok, false);
    assert.equal(blockedRls.refusalCode, 'RLS_PLANE_UNAVAILABLE');
    assert.equal(blockedRls.escalation, 'human-gate');

    // When both vector planes need startup credits, expiring-soonest Cloudflare credit pool wins
    const creditVectorTopo = cloneTopology(topo);
    creditVectorTopo.planes['cf:vectorize'].freeTier.usedUnits = 30_000_000;
    creditVectorTopo.planes['sb:pgvector-hnsw'].freeTier.usedUnits = 50_000;
    const expWinner = routeTopologyWorkload(
      creditVectorTopo,
      { workload: 'vector-search', estimatedUnits: 10_000, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(expWinner.ok, true);
    assert.equal(expWinner.selectedServiceId, 'cf:vectorize');
    assert.equal(expWinner.fundingSource, 'startup-credit');

    // When Cloudflare vectorize hits hard-stop, workload spills cleanly to Supabase pgvector-hnsw
    creditVectorTopo.planes['cf:vectorize'].spentUsd = 49; // >95% of $50
    const spillover = routeTopologyWorkload(
      creditVectorTopo,
      { workload: 'vector-search', estimatedUnits: 10_000, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(spillover.ok, true);
    assert.equal(spillover.selectedServiceId, 'sb:pgvector-hnsw');
    assert.equal(spillover.rejectedCandidates.length, 1);
    assert.equal(spillover.rejectedCandidates[0].refusalCode, 'SERVICE_BUDGET_HARD_STOP');

    // Unknown workload and NaN inputs fail closed without throwing
    const unknownWl = routeTopologyWorkload(
      topo,
      { workload: 'quantum-compute' as unknown as 'edge-sql', estimatedUnits: 1, estimatedCostUsd: 0 },
      NOW_MS,
    );
    assert.equal(unknownWl.ok, false);
    assert.equal(unknownWl.refusalCode, 'UNKNOWN_WORKLOAD');

    const nanCost = evaluateServiceSpend(
      topo,
      { serviceId: 'cf:kv', estimatedUnits: 10, estimatedCostUsd: Number.NaN },
      NOW_MS,
    );
    assert.equal(nanCost.ok, false);
    assert.equal(nanCost.refusalCode, 'INVALID_INPUT');
  });
});

describe('multi-harness surplus-harvesting router', () => {
  it('enforces Data Class 1 isolation strictly keeping Class 1 off opencode-go/*', () => {
    const goOnly: HarnessQuotaWindow[] = [
      {
        id: 'opencode-go-deepseek',
        harness: 'opencode-go',
        modelId: 'opencode-go/deepseek-v4.1-flash',
        usedPct: 10,
        hoursToReset: 8, // Even in deep surplus, Class 1 must NEVER touch opencode-go/*
        allowedDataClasses: [1, 2, 3], // Attempted override must still be blocked fail-closed!
        enabled: true,
      },
    ];

    const refused = selectSurplusHarness(goOnly, {
      tier: 'mechanical',
      profile: 'coding',
      dataClass: 1,
    });
    assert.equal(refused.ok, false);
    if (!refused.ok) {
      assert.equal(refused.refusalCode, 'DATA_CLASS_ISOLATION');
      assert.equal(refused.escalation, 'human-gate');
      assert.equal(refused.skipped[0].code, 'DATA_CLASS_1_OPENCODE_GO_BLOCKED');
    }

    // Even a mislabeled harness carrying modelId='opencode-go/deepseek-v4.1-flash' is caught
    assert.equal(isOpencodeGoWindow({ harness: 'cursor', modelId: 'opencode-go/deepseek-v4.1-flash' }), true);

    // With full catalog on Class 1, opencode-go and opencode-tokenpass are skipped and a paid CLI wins
    const catalog = createDefaultHarnessCatalog();
    const class1Route = selectSurplusHarness(catalog, {
      tier: 'build',
      profile: 'coding',
      dataClass: 1,
    });
    assert.equal(class1Route.ok, true);
    if (class1Route.ok) {
      assert.notEqual(class1Route.selected.harness, 'opencode-go');
      assert.notEqual(class1Route.selected.harness, 'opencode-tokenpass');
      assert.ok(class1Route.skipped.some((s) => s.code === 'DATA_CLASS_1_OPENCODE_GO_BLOCKED'));
    }

    // On Class 2 mechanical work with no surplus windows, cheap DeepSeek workhorse wins to protect subscriptions
    const class2Mech = selectSurplusHarness(catalog, {
      tier: 'mechanical',
      profile: 'coding',
      dataClass: 2,
    });
    assert.equal(class2Mech.ok, true);
    if (class2Mech.ok) {
      assert.equal(class2Mech.canonicalFamily, 'deepseek');
      assert.equal(class2Mech.surplusHarvested, false);
    }
  });

  it('skips throttled windows (>= 85% used) even when close to reset', () => {
    const windows: HarnessQuotaWindow[] = [
      {
        id: 'claude-opus-throttled-85',
        harness: 'claude',
        modelId: 'claude-opus-4-6',
        usedPct: 85, // Exact 85% boundary -> MUST skip
        hoursToReset: 4,
      },
      {
        id: 'codex-throttled-92',
        harness: 'codex',
        modelId: 'openai/gpt-5.4',
        usedPct: 92,
        hoursToReset: 12,
      },
      {
        id: 'antigravity-healthy-84',
        harness: 'antigravity',
        modelId: 'gemini-4-neon',
        usedPct: 84, // Below 85% -> eligible (not surplus since >= 70%)
        hoursToReset: 10,
      },
    ];

    assert.equal(isSurplusWindow(windows[0]), false);
    assert.equal(isSurplusWindow(windows[2]), false);

    const res = selectSurplusHarness(windows, {
      tier: 'ambitious',
      profile: 'reasoning',
      dataClass: 1,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.selected.id, 'antigravity-healthy-84');
      assert.equal(res.surplusHarvested, false);
      assert.equal(res.skipped.filter((s) => s.code === 'QUOTA_THROTTLED').length, 2);
    }
  });

  it('automatically harvests expiring surplus windows (<= 36h to reset & < 70% used) across harnesses', () => {
    const windows: HarnessQuotaWindow[] = [
      {
        id: 'claude-fable-surplus-18h',
        harness: 'claude',
        modelId: 'claude-fable-4-7',
        usedPct: 45,
        hoursToReset: 18, // Surplus!
      },
      {
        id: 'codex-fresh-120h',
        harness: 'codex',
        modelId: 'openai/gpt-5.4',
        usedPct: 10,
        hoursToReset: 120, // Not surplus (>36h)
      },
      {
        id: 'antigravity-borderline-70pct',
        harness: 'antigravity',
        modelId: 'gemini-4-neon',
        usedPct: 70, // Exact 70% is NOT < 70% -> not surplus
        hoursToReset: 12,
      },
      {
        id: 'opencode-tokenpass-deepseek',
        harness: 'opencode-tokenpass',
        modelId: 'vercel/deepseek/deepseek-v4.1-flash',
        usedPct: 15,
        hoursToReset: 240,
      },
    ];

    assert.equal(isSurplusWindow(windows[0]), true);
    assert.equal(isSurplusWindow(windows[1]), false);
    assert.equal(isSurplusWindow(windows[2]), false);

    // Claude Fable surplus (18h, 45%) gets harvested even though Codex has lower usedPct (10%, 120h)
    const harvested = selectSurplusHarness(windows, {
      tier: 'ambitious',
      profile: 'coding',
      dataClass: 2,
    });
    assert.equal(harvested.ok, true);
    if (harvested.ok) {
      assert.equal(harvested.schema_version, SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION);
      assert.equal(harvested.selected.id, 'claude-fable-surplus-18h');
      assert.equal(harvested.surplusHarvested, true);
      assert.equal(harvested.canonicalFamily, 'anthropic');
      assert.match(harvested.rationale, /surplus-harvest/);
    }

    // Among multiple surplus windows, soonest-expiring window is harvested first
    const competingSurplus: HarnessQuotaWindow[] = [
      { id: 'cursor-surplus-30h', harness: 'cursor', modelId: 'cursor/claude-sonnet-4-6', usedPct: 30, hoursToReset: 30 },
      { id: 'codex-surplus-6h', harness: 'codex', modelId: 'openai/gpt-5.4', usedPct: 40, hoursToReset: 6 },
      { id: 'antigravity-surplus-36h', harness: 'antigravity', modelId: 'gemini-4-neon', usedPct: 20, hoursToReset: 36 },
    ];
    assert.equal(isSurplusWindow(competingSurplus[2]), true); // exact 36h boundary qualifies

    const urgent = selectSurplusHarness(competingSurplus, {
      tier: 'judgment',
      profile: 'coding',
      dataClass: 1,
    });
    assert.equal(urgent.ok, true);
    if (urgent.ok) {
      assert.equal(urgent.selected.id, 'codex-surplus-6h');
      assert.equal(urgent.surplusHarvested, true);
    }
  });

  it('enforces strict Maker != Checker canonical family separation on verify tasks including wrapped models', () => {
    assert.equal(normalizeModelFamily('claude-fable-4-7'), 'anthropic');
    assert.equal(normalizeModelFamily('cursor/claude-sonnet-4-6'), 'anthropic');
    assert.equal(normalizeModelFamily('vercel/openai/gpt-5.4'), 'openai');
    assert.equal(normalizeModelFamily('gemini-4-neon'), 'google');
    assert.equal(normalizeModelFamily('vercel/amazon/ergo-1.0'), 'amazon');
    assert.equal(normalizeModelFamily('vercel/moonshotai/kimi-k3.1-pro'), 'moonshotai');
    assert.equal(normalizeModelFamily('vercel/zai/glm-5.3'), 'zai');

    const cursorClaude: HarnessQuotaWindow = {
      id: 'cursor-claude',
      harness: 'cursor',
      modelId: 'cursor/claude-sonnet-4-6',
      usedPct: 20,
      hoursToReset: 10,
    };
    assert.deepEqual(extractWindowFamilies(cursorClaude), ['anthropic']);
    assert.equal(normalizeModelFamily('cursor/composer-1'), 'composer');

    // 1. Missing maker identity on verify MUST fail closed
    const missingMaker = selectSurplusHarness(createDefaultHarnessCatalog(), {
      tier: 'verify',
      profile: 'coding',
      dataClass: 2,
    });
    assert.equal(missingMaker.ok, false);
    if (!missingMaker.ok) {
      assert.equal(missingMaker.refusalCode, 'MISSING_MAKER_IDENTITY');
      assert.equal(missingMaker.escalation, 'human-gate');
    }

    // 2. Reject ALL same-family candidates (Claude Fable, Claude Sonnet, Claude Opus, AND Cursor wrapping Claude)
    const onlyAnthropic: HarnessQuotaWindow[] = [
      { id: 'claude-fable', harness: 'claude', modelId: 'claude-fable-4-7', usedPct: 20, hoursToReset: 10 },
      { id: 'claude-opus', harness: 'claude', modelId: 'claude-opus-4-6', usedPct: 25, hoursToReset: 12 },
      cursorClaude,
    ];
    const rejectedSameFamily = selectSurplusHarness(onlyAnthropic, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerModel: 'claude-sonnet-4-6',
    });
    assert.equal(rejectedSameFamily.ok, false);
    if (!rejectedSameFamily.ok) {
      assert.equal(rejectedSameFamily.refusalCode, 'NO_INDEPENDENT_CHECKER');
      assert.equal(rejectedSameFamily.escalation, 'human-gate');
      assert.equal(rejectedSameFamily.skipped.length, 3);
      assert.ok(rejectedSameFamily.skipped.every((s) => s.code === 'MAKER_CHECKER_CONFLICT'));
    }

    // 3. When an independent family exists (e.g., Codex/OpenAI reviewing Anthropic maker), it succeeds
    const mixed: HarnessQuotaWindow[] = [
      ...onlyAnthropic,
      { id: 'codex-checker', harness: 'codex', modelId: 'openai/gpt-5.4', usedPct: 35, hoursToReset: 20 },
    ];
    const independent = selectSurplusHarness(mixed, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerFamily: 'anthropic',
    });
    assert.equal(independent.ok, true);
    if (independent.ok) {
      assert.equal(independent.selected.id, 'codex-checker');
      assert.equal(independent.canonicalFamily, 'openai');
      assert.equal(independent.makerFamily, 'anthropic');
      assert.equal(independent.makerCheckerVerified, true);
      assert.equal(independent.surplusHarvested, true);
    }
  });

  it('handles edge cases fail-closed: empty windows, all throttled, unknown tier/profile/dataClass, and corrupt telemetry', () => {
    // 1. Empty windows
    const empty = selectSurplusHarness([], { tier: 'build', profile: 'coding', dataClass: 2 });
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.equal(empty.refusalCode, 'EMPTY_WINDOWS');

    // 2. All throttled
    const allThrottled = selectSurplusHarness(
      [
        { id: 'w1', harness: 'claude', modelId: 'claude-opus-4-6', usedPct: 85, hoursToReset: 5 },
        { id: 'w2', harness: 'codex', modelId: 'openai/gpt-5.4', usedPct: 99, hoursToReset: 2 },
        { id: 'w3', harness: 'antigravity', modelId: 'gemini-4-neon', usedPct: 100, hoursToReset: 1 },
      ],
      { tier: 'ambitious', profile: 'reasoning', dataClass: 1 },
    );
    assert.equal(allThrottled.ok, false);
    if (!allThrottled.ok) assert.equal(allThrottled.refusalCode, 'ALL_WINDOWS_THROTTLED');

    // 3. Unknown tier, unknown profile, invalid dataClass
    const unknownTier = selectSurplusHarness(createDefaultHarnessCatalog(), {
      tier: 'overdrive' as unknown as 'build',
      profile: 'coding',
      dataClass: 2,
    });
    assert.equal(unknownTier.ok, false);
    if (!unknownTier.ok) assert.equal(unknownTier.refusalCode, 'INVALID_REQUEST');

    const unknownProfile = selectSurplusHarness(createDefaultHarnessCatalog(), {
      tier: 'build',
      profile: 'magic' as unknown as 'coding',
      dataClass: 2,
    });
    assert.equal(unknownProfile.ok, false);
    if (!unknownProfile.ok) assert.equal(unknownProfile.refusalCode, 'INVALID_REQUEST');

    const badDataClass = selectSurplusHarness(createDefaultHarnessCatalog(), {
      tier: 'build',
      profile: 'coding',
      dataClass: 4 as unknown as 1,
    });
    assert.equal(badDataClass.ok, false);
    if (!badDataClass.ok) assert.equal(badDataClass.refusalCode, 'INVALID_REQUEST');

    // 4. Corrupt telemetry skipped cleanly while healthy window still succeeds
    const withCorrupt: HarnessQuotaWindow[] = [
      { id: 'nan-used', harness: 'claude', modelId: 'claude-fable-4-7', usedPct: Number.NaN, hoursToReset: 10 },
      { id: 'neg-hours', harness: 'codex', modelId: 'openai/gpt-5.4', usedPct: 20, hoursToReset: -5 },
      { id: 'over-100', harness: 'cursor', modelId: 'cursor/claude-sonnet-4-6', usedPct: 120, hoursToReset: 10 },
      { id: 'good-gemini', harness: 'antigravity', modelId: 'gemini-4-neon', usedPct: 40, hoursToReset: 24 },
    ];
    const recovered = selectSurplusHarness(withCorrupt, {
      tier: 'build',
      profile: 'design',
      dataClass: 1,
    });
    assert.equal(recovered.ok, true);
    if (recovered.ok) {
      assert.equal(recovered.selected.id, 'good-gemini');
      assert.equal(recovered.skipped.filter((s) => s.code === 'INVALID_TELEMETRY').length, 3);
    }
  });
});

describe('combined credit-aware dispatch planner', () => {
  it('approves when both infra credit guard and surplus harness router pass, and fails closed if either blocks', () => {
    const topo = createDefaultStartupCreditTopology({ cloudflareCreditUsd: 500, supabaseCreditUsd: 300 });
    const windows = createDefaultHarnessCatalog();
    windows[3].hoursToReset = 12; // Make codex-weekly surplus (35%, 12h)

    const okPlan = planCreditAwareDispatch(
      {
        topology: topo,
        workload: { workload: 'durable-workflow', estimatedUnits: 100, estimatedCostUsd: 0 },
        windows,
        route: { tier: 'verify', profile: 'coding', dataClass: 1, makerModel: 'claude-fable-4-7' },
      },
      NOW_MS,
    );
    assert.equal(okPlan.schema_version, CREDIT_AWARE_DISPATCH_SCHEMA_VERSION);
    assert.equal(okPlan.ok, true);
    assert.equal(okPlan.escalation, 'autonomous');
    assert.equal(okPlan.topologyDecision.selectedServiceId, 'cf:workflows');
    assert.equal(okPlan.harnessDecision.ok, true);
    if (okPlan.harnessDecision.ok) {
      assert.equal(okPlan.harnessDecision.selected.id, 'codex-weekly');
      assert.equal(okPlan.harnessDecision.surplusHarvested, true);
    }

    // Blocking infrastructure spend fails the entire dispatch closed to human-gate
    const cappedTopo = cloneTopology(topo);
    cappedTopo.planes['cf:workflows'].freeTier.usedUnits = 100_000;
    cappedTopo.planes['cf:workflows'].spentUsd = 89; // ceiling $90, hard-stop $85.50
    const blockedPlan = planCreditAwareDispatch(
      {
        topology: cappedTopo,
        workload: {
          workload: 'durable-workflow',
          estimatedUnits: 1_000,
          estimatedCostUsd: 5,
          allowCrossProviderFallback: false,
          preferredProvider: 'cloudflare',
        },
        windows,
        route: { tier: 'build', profile: 'coding', dataClass: 2 },
      },
      NOW_MS,
    );
    assert.equal(blockedPlan.ok, false);
    assert.equal(blockedPlan.escalation, 'human-gate');
    assert.equal(blockedPlan.topologyDecision.ok, false);
  });
});

describe('cross-harness guardrail regressions (PR #70)', () => {
  it('1. blocks wrapped opencode-go models across any provider/lane/wrapper segment on Data Class 1', () => {
    const wrappedVariants: HarnessQuotaWindow[] = [
      {
        id: 'cursor-wrapped-go',
        harness: 'cursor',
        modelId: 'cursor/opencode-go/deepseek-v4.1-flash',
        usedPct: 10,
        hoursToReset: 6,
      },
      {
        id: 'vercel-wrapped-go',
        harness: 'cursor',
        modelId: 'vercel/opencode-go/deepseek-v4.1-flash',
        usedPct: 12,
        hoursToReset: 8,
      },
      {
        id: 'litellm-colon-go',
        harness: 'cursor',
        modelId: 'litellm:opencode-go/deepseek-v4.1-flash',
        usedPct: 15,
        hoursToReset: 10,
      },
    ];

    for (const w of wrappedVariants) {
      assert.equal(isOpencodeGoWindow(w), true, `Expected opencode-go detection for ${w.modelId}`);
    }

    const res = selectSurplusHarness(wrappedVariants, {
      tier: 'build',
      profile: 'coding',
      dataClass: 1,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.refusalCode, 'DATA_CLASS_ISOLATION');
      assert.equal(res.escalation, 'human-gate');
      assert.equal(res.skipped.length, 3);
      assert.ok(res.skipped.every((s) => s.code === 'DATA_CLASS_1_OPENCODE_GO_BLOCKED'));
    }
  });

  it('2. catches dot-delimited wrapped Anthropic models and rejects unknown maker or checker families on verify', () => {
    // cursor/anthropic.claude-sonnet-4-6 MUST resolve to anthropic and be rejected for Anthropic maker
    assert.equal(normalizeModelFamily('cursor/anthropic.claude-sonnet-4-6'), 'anthropic');
    assert.deepEqual(
      extractWindowFamilies({ harness: 'cursor', modelId: 'cursor/anthropic.claude-sonnet-4-6' }),
      ['anthropic'],
    );
    assert.equal(normalizeModelFamily('unknown-maker-xyz'), '');
    assert.equal(normalizeModelFamily('cursor/unknown-model'), '');

    const cursorAnthropicOnly: HarnessQuotaWindow[] = [
      {
        id: 'cursor-dot-anthropic',
        harness: 'cursor',
        modelId: 'cursor/anthropic.claude-sonnet-4-6',
        usedPct: 20,
        hoursToReset: 10,
      },
    ];
    const sameFamilyBlocked = selectSurplusHarness(cursorAnthropicOnly, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerFamily: 'anthropic',
    });
    assert.equal(sameFamilyBlocked.ok, false);
    if (!sameFamilyBlocked.ok) {
      assert.equal(sameFamilyBlocked.refusalCode, 'NO_INDEPENDENT_CHECKER');
      assert.equal(sameFamilyBlocked.escalation, 'human-gate');
      assert.equal(sameFamilyBlocked.skipped[0].code, 'MAKER_CHECKER_CONFLICT');
    }

    // Unknown maker family/model MUST fail closed on verify (never allowed to pass Maker != Checker)
    for (const badMaker of [
      { makerFamily: 'unknown-vendor' },
      { makerModel: 'cursor/mystery-model-v1' },
      { makerHarness: 'cursor' },
      { makerFamily: '   ' },
    ]) {
      const unknownMakerRes = selectSurplusHarness(createDefaultHarnessCatalog(), {
        tier: 'verify',
        profile: 'coding',
        dataClass: 1,
        ...badMaker,
      });
      assert.equal(unknownMakerRes.ok, false, `Expected fail-closed for ${JSON.stringify(badMaker)}`);
      if (!unknownMakerRes.ok) {
        assert.equal(unknownMakerRes.refusalCode, 'MISSING_MAKER_IDENTITY');
        assert.equal(unknownMakerRes.escalation, 'human-gate');
      }
    }

    // Candidate checker with unresolved underlying family MUST also be rejected fail-closed on verify
    const unresolvedCheckerOnly: HarnessQuotaWindow[] = [
      {
        id: 'cursor-mystery',
        harness: 'cursor',
        modelId: 'cursor/proprietary-mystery-1',
        usedPct: 10,
        hoursToReset: 12,
      },
    ];
    const unresolvedRes = selectSurplusHarness(unresolvedCheckerOnly, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerFamily: 'anthropic',
    });
    assert.equal(unresolvedRes.ok, false);
    if (!unresolvedRes.ok) {
      assert.equal(unresolvedRes.refusalCode, 'NO_INDEPENDENT_CHECKER');
      assert.equal(unresolvedRes.skipped[0].code, 'UNRESOLVED_CHECKER_FAMILY');
    }
  });

  it('3. prevents policy overrides from weakening >=85% throttle or >70% / >36h surplus ceilings', () => {
    const throttledHighWindow: HarnessQuotaWindow = {
      id: 'claude-92pct-48h',
      harness: 'claude',
      modelId: 'claude-opus-4-6',
      usedPct: 92,
      hoursToReset: 48,
    };
    const loosePolicy = {
      throttleThresholdPct: 95,
      surplusMaxUsedPct: 95,
      surplusMaxHoursToReset: 72,
    };

    // Must NOT classify as surplus and must NOT be selected despite loose overrides
    assert.equal(isSurplusWindow(throttledHighWindow, loosePolicy), false);
    const res = selectSurplusHarness(
      [throttledHighWindow],
      { tier: 'ambitious', profile: 'reasoning', dataClass: 1 },
      loosePolicy,
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.refusalCode, 'ALL_WINDOWS_THROTTLED');
    }

    // Also cannot classify a 72% used / 48h window as surplus via loose overrides
    const nonSurplusWindow: HarnessQuotaWindow = {
      id: 'codex-72pct-48h',
      harness: 'codex',
      modelId: 'openai/gpt-5.4',
      usedPct: 72,
      hoursToReset: 48,
    };
    assert.equal(isSurplusWindow(nonSurplusWindow, loosePolicy), false);
    const routed = selectSurplusHarness(
      [nonSurplusWindow],
      { tier: 'ambitious', profile: 'coding', dataClass: 1 },
      loosePolicy,
    );
    assert.equal(routed.ok, true);
    if (routed.ok) {
      assert.equal(routed.surplusHarvested, false);
    }

    // Tighter overrides (<=85%, <=70%, <=36h) remain honored
    const tightWindow: HarnessQuotaWindow = {
      id: 'codex-65pct-30h',
      harness: 'codex',
      modelId: 'openai/gpt-5.4',
      usedPct: 65,
      hoursToReset: 30,
    };
    assert.equal(isSurplusWindow(tightWindow, { surplusMaxUsedPct: 60, surplusMaxHoursToReset: 24 }), false);
    assert.equal(isSurplusWindow(tightWindow, { surplusMaxUsedPct: 68, surplusMaxHoursToReset: 32 }), true);
  });

  it('4. enforces strict provider-plane-to-pool isolation so Cloudflare services cannot draw Supabase credits', () => {
    // Attempt 1: mutate cf:workers-ai plane.provider -> 'supabase' while Cloudflare has $0 credits
    const tamperedPlaneTopo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 0,
      supabaseCreditUsd: 500,
    });
    tamperedPlaneTopo.planes['cf:workers-ai'].freeTier.usedUnits = 10_000;
    (tamperedPlaneTopo.planes['cf:workers-ai'] as { provider: string }).provider = 'supabase';

    const evalTamperedPlane = evaluateServiceSpend(
      tamperedPlaneTopo,
      { serviceId: 'cf:workers-ai', estimatedUnits: 1_000, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(evalTamperedPlane.ok, false);
    assert.equal(evalTamperedPlane.refusalCode, 'INVALID_INPUT');
    assert.equal(evalTamperedPlane.escalation, 'human-gate');

    // Attempt 2: swap creditPools.cloudflare with Supabase's credit pool object
    const swappedPoolTopo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 0,
      supabaseCreditUsd: 500,
    });
    swappedPoolTopo.planes['cf:workers-ai'].freeTier.usedUnits = 10_000;
    (swappedPoolTopo.creditPools as Record<string, unknown>).cloudflare = swappedPoolTopo.creditPools.supabase;

    const evalSwappedPool = evaluateServiceSpend(
      swappedPoolTopo,
      { serviceId: 'cf:workers-ai', estimatedUnits: 1_000, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(evalSwappedPool.ok, false);
    assert.equal(evalSwappedPool.refusalCode, 'INVALID_INPUT');
    assert.equal(evalSwappedPool.escalation, 'human-gate');

    // Attempt 3: mismatch plane slot key vs plane.id / plane.service
    const mismatchedIdTopo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 500,
      supabaseCreditUsd: 500,
    });
    (mismatchedIdTopo.planes['cf:workers-ai'] as { id: string; service: string }).id = 'sb:postgres';
    (mismatchedIdTopo.planes['cf:workers-ai'] as { id: string; service: string }).service = 'postgres';
    const evalMismatchedId = evaluateServiceSpend(
      mismatchedIdTopo,
      { serviceId: 'cf:workers-ai', estimatedUnits: 100, estimatedCostUsd: 0 },
      NOW_MS,
    );
    assert.equal(evalMismatchedId.ok, false);
    assert.equal(evalMismatchedId.refusalCode, 'INVALID_INPUT');
  });

  it('5. rejects impossible calendar rollover dates like February 30 fail-closed', () => {
    for (const impossibleDate of [
      '2027-02-30T00:00:00Z',
      '2027-02-29T12:00:00Z', // 2027 is not a leap year
      '2027-04-31T23:59:59Z',
      '2027-13-01T00:00:00Z',
      '2027-06-15T25:00:00Z',
    ]) {
      assert.equal(parseStrictIsoTimestamp(impossibleDate), null, `Expected null for ${impossibleDate}`);

      const topo = createDefaultStartupCreditTopology({
        cloudflareCreditUsd: 500,
        cloudflareExpiresAtIso: impossibleDate,
      });
      topo.planes['cf:d1'].freeTier.usedUnits = 5_000_000;
      const res = evaluateServiceSpend(
        topo,
        { serviceId: 'cf:d1', estimatedUnits: 10_000, estimatedCostUsd: 1 },
        NOW_MS,
      );
      assert.equal(res.ok, false);
      assert.equal(res.refusalCode, 'CREDIT_POOL_EXPIRED');
      assert.equal(res.escalation, 'human-gate');
    }

    // Valid leap-year date (2028-02-29) and offset timestamp remain accepted
    assert.notEqual(parseStrictIsoTimestamp('2028-02-29T23:59:59Z'), null);
    assert.notEqual(parseStrictIsoTimestamp('2027-06-30T12:00:00+02:00'), null);
  });

  it('6. selects free-tier plane first even when caller supplies a positive fallback cost estimate', () => {
    // cf:vectorize has exhausted free-tier (must spend $2 from expiring CF credits),
    // while sb:pgvector-hnsw still has full free-tier headroom (50,000 queries).
    const topo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 500,
      supabaseCreditUsd: 300,
      cloudflareExpiresAtIso: '2027-01-10T00:00:00Z', // expiring soon!
      supabaseExpiresAtIso: '2027-12-31T00:00:00Z',
    });
    topo.planes['cf:vectorize'].freeTier.usedUnits = 30_000_000; // CF free-tier exhausted

    // Positive fallback estimatedCostUsd=2 MUST NOT prevent sb:pgvector-hnsw from routing on $0 free tier
    const placement = routeTopologyWorkload(
      topo,
      {
        workload: 'vector-search',
        estimatedUnits: 1_000,
        estimatedCostUsd: 2,
        preferredProvider: 'cloudflare', // even with CF preferred, $0 free tier must beat paid credits
      },
      NOW_MS,
    );
    assert.equal(placement.ok, true);
    assert.equal(placement.selectedServiceId, 'sb:pgvector-hnsw');
    assert.equal(placement.selectedProvider, 'supabase');
    assert.equal(placement.fundingSource, 'free-tier');

    // Direct service evaluation also honors free-tier headroom at $0 micro-USD when units fit
    const directFree = evaluateServiceSpend(
      topo,
      { serviceId: 'sb:pgvector-hnsw', estimatedUnits: 1_000, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(directFree.ok, true);
    assert.equal(directFree.fundingSource, 'free-tier');
    assert.equal(directFree.estimatedCostMicroUsd, 0);
    assert.equal(directFree.remainingFreeTierUnits, 49_000);
  });

  it('7. treats multi-vendor host prefixes (google-vertex-ai/unknown-model) as unresolved on both maker and checker sides', () => {
    for (const unresolved of [
      'google-vertex-ai/unknown-model',
      'vertex-ai/unknown-model',
      'aws-bedrock/unknown-model',
      'azure-ai/unknown-model',
      'openrouter/unknown-model',
      'litellm/unknown-model',
      'cloudflare/unknown-model',
      'workers-ai/unknown-model',
      'together/unknown-model',
      'fireworks/unknown-model',
      'groq/unknown-model',
    ]) {
      assert.equal(normalizeModelFamily(unresolved), '', `Expected unresolved family for ${unresolved}`);
    }

    // Known underlying models behind multi-vendor hosts still resolve accurately
    assert.equal(normalizeModelFamily('google-vertex-ai/gemini-2.5-pro'), 'google');
    assert.equal(normalizeModelFamily('google-vertex-ai/claude-sonnet-4-6'), 'anthropic');

    // Checker using cursor + google-vertex-ai/unknown-model MUST be rejected against Anthropic maker
    const vertexUnknownChecker: HarnessQuotaWindow[] = [
      {
        id: 'cursor-vertex-unknown',
        harness: 'cursor',
        modelId: 'google-vertex-ai/unknown-model',
        usedPct: 15,
        hoursToReset: 12,
      },
    ];
    const checkerRejected = selectSurplusHarness(vertexUnknownChecker, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerFamily: 'anthropic',
    });
    assert.equal(checkerRejected.ok, false);
    if (!checkerRejected.ok) {
      assert.equal(checkerRejected.refusalCode, 'NO_INDEPENDENT_CHECKER');
      assert.equal(checkerRejected.escalation, 'human-gate');
      assert.equal(checkerRejected.skipped[0].code, 'UNRESOLVED_CHECKER_FAMILY');
    }

    // Same unknown model as maker against Claude checker MUST also fail closed
    const claudeChecker: HarnessQuotaWindow[] = [
      {
        id: 'claude-checker',
        harness: 'claude',
        modelId: 'claude-sonnet-4-6',
        usedPct: 20,
        hoursToReset: 12,
      },
    ];
    const makerRejected = selectSurplusHarness(claudeChecker, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerModel: 'google-vertex-ai/unknown-model',
    });
    assert.equal(makerRejected.ok, false);
    if (!makerRejected.ok) {
      assert.equal(makerRejected.refusalCode, 'MISSING_MAKER_IDENTITY');
      assert.equal(makerRejected.escalation, 'human-gate');
    }
  });

  it('8. ranks free-tier strictly ahead of startup-credits regardless of historical utilization and handles 0-unit positive fallback', () => {
    // Exhaust cf:vectorize free units, leave sb:pgvector-hnsw free, set historical spentUsd=25 / budgetCeilingUsd=1
    const topo = createDefaultStartupCreditTopology({
      cloudflareCreditUsd: 500,
      supabaseCreditUsd: 300,
      cloudflareExpiresAtIso: '2027-01-10T00:00:00Z',
    });
    topo.planes['cf:vectorize'].freeTier.usedUnits = 30_000_000;
    topo.planes['sb:pgvector-hnsw'].spentUsd = 25;
    topo.planes['sb:pgvector-hnsw'].budgetCeilingUsd = 1;

    const placement = routeTopologyWorkload(
      topo,
      {
        workload: 'vector-search',
        estimatedUnits: 1_000,
        estimatedCostUsd: 2,
      },
      NOW_MS,
    );
    assert.equal(placement.ok, true);
    assert.equal(placement.selectedServiceId, 'sb:pgvector-hnsw');
    assert.equal(placement.selectedProvider, 'supabase');
    assert.equal(placement.fundingSource, 'free-tier');

    // Zero units with positive fallback cost routes via free-tier at $0 while free-tier headroom remains
    const zeroUnitWithFallback = evaluateServiceSpend(
      topo,
      { serviceId: 'sb:pgvector-hnsw', estimatedUnits: 0, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(zeroUnitWithFallback.ok, true);
    assert.equal(zeroUnitWithFallback.fundingSource, 'free-tier');
    assert.equal(zeroUnitWithFallback.estimatedCostMicroUsd, 0);

    // Zero units with positive cost when free-tier headroom IS exhausted draws startup credits
    const zeroUnitExhausted = evaluateServiceSpend(
      topo,
      { serviceId: 'cf:vectorize', estimatedUnits: 0, estimatedCostUsd: 2 },
      NOW_MS,
    );
    assert.equal(zeroUnitExhausted.ok, true);
    assert.equal(zeroUnitExhausted.fundingSource, 'startup-credit');
    assert.equal(zeroUnitExhausted.estimatedCostMicroUsd, 2_000_000);
  });

  it('9. rejects unresolved model IDs before harness fallback on both maker and checker sides', () => {
    // Maker side: makerHarness='antigravity' + makerModel='google-vertex-ai/unknown-model' MUST fail closed
    const claudeChecker: HarnessQuotaWindow[] = [
      {
        id: 'claude-checker',
        harness: 'claude',
        modelId: 'claude-sonnet-4-6',
        usedPct: 20,
        hoursToReset: 12,
      },
    ];
    const makerFallbackBlocked = selectSurplusHarness(claudeChecker, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerHarness: 'antigravity',
      makerModel: 'google-vertex-ai/unknown-model',
    });
    assert.equal(makerFallbackBlocked.ok, false);
    if (!makerFallbackBlocked.ok) {
      assert.equal(makerFallbackBlocked.refusalCode, 'MISSING_MAKER_IDENTITY');
      assert.equal(makerFallbackBlocked.escalation, 'human-gate');
    }

    // Checker side: harness='antigravity' + modelId='google-vertex-ai/unknown-model' MUST fail closed
    const antigravityUnknownChecker: HarnessQuotaWindow[] = [
      {
        id: 'antigravity-vertex-unknown',
        harness: 'antigravity',
        modelId: 'google-vertex-ai/unknown-model',
        usedPct: 15,
        hoursToReset: 12,
      },
    ];
    assert.deepEqual(extractWindowFamilies(antigravityUnknownChecker[0]), []);
    const checkerFallbackBlocked = selectSurplusHarness(antigravityUnknownChecker, {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerFamily: 'anthropic',
    });
    assert.equal(checkerFallbackBlocked.ok, false);
    if (!checkerFallbackBlocked.ok) {
      assert.equal(checkerFallbackBlocked.refusalCode, 'NO_INDEPENDENT_CHECKER');
      assert.equal(checkerFallbackBlocked.escalation, 'human-gate');
      assert.equal(checkerFallbackBlocked.skipped[0].code, 'UNRESOLVED_CHECKER_FAMILY');
    }
  });

  it('10. retains resolved composer family after stripping cursor host token (independent of codex, blocked against composer)', () => {
    const composerWindow: HarnessQuotaWindow = {
      id: 'cursor-composer-1',
      harness: 'cursor',
      modelId: 'cursor/composer-1',
      usedPct: 25,
      hoursToReset: 18,
    };
    assert.equal(normalizeModelFamily('cursor/composer-1'), 'composer');
    assert.deepEqual(extractWindowFamilies(composerWindow), ['composer']);

    // Accepted as independent checker for makerHarness='codex' (openai != composer)
    const independentOfCodex = selectSurplusHarness([composerWindow], {
      tier: 'verify',
      profile: 'coding',
      dataClass: 1,
      makerHarness: 'codex',
    });
    assert.equal(independentOfCodex.ok, true);
    if (independentOfCodex.ok) {
      assert.equal(independentOfCodex.selected.id, 'cursor-composer-1');
      assert.equal(independentOfCodex.canonicalFamily, 'composer');
      assert.equal(independentOfCodex.makerFamily, 'openai');
      assert.equal(independentOfCodex.makerCheckerVerified, true);
    }

    // Rejected when maker is cursor/composer-1 or makerFamily='composer' (composer == composer)
    for (const sameComposerMaker of [
      { makerModel: 'cursor/composer-1' },
      { makerModel: 'cursor/composer-2' },
      { makerFamily: 'composer' },
    ]) {
      const blocked = selectSurplusHarness([composerWindow], {
        tier: 'verify',
        profile: 'coding',
        dataClass: 1,
        ...sameComposerMaker,
      });
      assert.equal(blocked.ok, false, `Expected same-family block for ${JSON.stringify(sameComposerMaker)}`);
      if (!blocked.ok) {
        assert.equal(blocked.refusalCode, 'NO_INDEPENDENT_CHECKER');
        assert.equal(blocked.escalation, 'human-gate');
        assert.equal(blocked.skipped[0].code, 'MAKER_CHECKER_CONFLICT');
      }
    }
  });
});
