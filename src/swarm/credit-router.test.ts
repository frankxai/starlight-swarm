import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeVendorFamily,
  selectProviderForTask,
  type ProviderPool,
} from './credit-router';

const NOW_MS = Date.parse('2026-12-15T00:00:00Z');

const SAMPLE_POOLS: ProviderPool[] = [
  {
    id: 'cf-clef-flash',
    vendor: 'cloudflare',
    modelId: '@cf/cloudflare/clef-flash',
    tier: 'edge-decision',
    remainingUsd: 5,
    expiresAtIso: null,
    weeklyQuotaPct: null,
    enabled: true,
  },
  {
    id: 'openai-dec28',
    vendor: 'openai',
    modelId: 'openai/gpt-5-mini',
    tier: 'bulk-credit',
    remainingUsd: 200,
    expiresAtIso: '2026-12-28T23:59:59Z',
    weeklyQuotaPct: null,
    enabled: true,
  },
  {
    id: 'vercel-token-pass',
    vendor: 'deepseek',
    modelId: 'deepseek/deepseek-v4.1-flash',
    tier: 'bulk-credit',
    remainingUsd: 150,
    expiresAtIso: '2027-01-18T00:00:00Z',
    weeklyQuotaPct: null,
    enabled: true,
  },
  {
    id: 'claude-max',
    vendor: 'anthropic',
    modelId: 'claude-sonnet-4',
    tier: 'subscription',
    remainingUsd: null,
    expiresAtIso: null,
    weeklyQuotaPct: 38,
    enabled: true,
  },
];

describe('credit-router', () => {
  it('routes triage and visual-qa tasks to edge-decision Clef pools first', () => {
    const res = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'triage', makerVendor: 'anthropic', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.selected.id, 'cf-clef-flash');
      assert.equal(res.selected.tier, 'edge-decision');
    }
  });

  it('burns expiring bulk credits (OpenAI $200 Dec 28) before longer-lived credits and protected subscriptions', () => {
    const res = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'bulk-review', makerVendor: 'anthropic', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.selected.id, 'openai-dec28');
      assert.match(res.rationale, /expiring soon/);
    }
  });

  it('enforces maker != checker vendor exclusion across aliases, gateway wrappers, and multi-segment modelIds', () => {
    const res = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'bulk-review', makerVendor: 'codex', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.selected.id, 'vercel-token-pass');
      assert.equal(res.normalizedVendor, 'deepseek');
    }

    // Gateway pool carrying vendor='vercel' + modelId='openai/gpt-5/high' must still be excluded for codex maker
    const gatewayMasked: ProviderPool[] = [
      {
        id: 'vercel-masked-openai',
        vendor: 'vercel',
        modelId: 'openai/gpt-5/high',
        tier: 'bulk-credit',
        remainingUsd: 100,
        expiresAtIso: '2026-12-20T00:00:00Z',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'vercel-deepseek',
        vendor: 'vercel',
        modelId: 'deepseek/deepseek-v4.1-flash',
        tier: 'bulk-credit',
        remainingUsd: 100,
        expiresAtIso: '2027-01-15T00:00:00Z',
        weeklyQuotaPct: null,
        enabled: true,
      },
    ];
    const picked = selectProviderForTask(
      gatewayMasked,
      { taskKind: 'bulk-review', makerVendor: 'codex', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(picked.ok, true);
    if (picked.ok) assert.equal(picked.selected.id, 'vercel-deepseek');

    assert.equal(normalizeVendorFamily('google-ai-studio/gemini-2.5-pro'), 'google');
    assert.equal(normalizeVendorFamily('z-ai/glm-5'), 'zai');
    assert.equal(normalizeVendorFamily('gpt-5-mini'), 'openai');
    assert.equal(normalizeVendorFamily('codex-mini-latest'), 'openai');
    assert.equal(normalizeVendorFamily('us.anthropic.claude-sonnet-4'), 'anthropic');
    assert.equal(normalizeVendorFamily('vercel/openai/gpt-5/high'), 'openai');

    // Gateway-wrapped maker identifier must still exclude matching vendor pools on bulk-review
    const wrappedMakerPicked = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'bulk-review', makerVendor: 'vercel/openai/gpt-5/high', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(wrappedMakerPicked.ok, true);
    if (wrappedMakerPicked.ok) assert.equal(wrappedMakerPicked.selected.id, 'vercel-token-pass');

    // Bedrock and codex-mini model strings must be excluded under maker != checker
    const wrappedPools: ProviderPool[] = [
      {
        id: 'bedrock-claude',
        vendor: 'aws-bedrock',
        modelId: 'us.anthropic.claude-sonnet-4',
        tier: 'bulk-credit',
        remainingUsd: 100,
        expiresAtIso: '2026-12-20T00:00:00Z',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'codex-mini',
        vendor: 'gateway-openai',
        modelId: 'codex-mini-latest',
        tier: 'bulk-credit',
        remainingUsd: 100,
        expiresAtIso: '2026-12-20T00:00:00Z',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'xai-grok',
        vendor: 'xai',
        modelId: 'x-ai/grok-4.7',
        tier: 'payg',
        remainingUsd: 9.37,
        expiresAtIso: null,
        weeklyQuotaPct: null,
        enabled: true,
      },
    ];
    const wrappedPicked = selectProviderForTask(
      wrappedPools,
      { taskKind: 'bulk-review', makerVendor: 'anthropic', excludeVendors: ['openai'], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(wrappedPicked.ok, true);
    if (wrappedPicked.ok) assert.equal(wrappedPicked.selected.id, 'xai-grok');

    // bulk-review with no makerVendor and no excludeVendors must fail closed
    const blindReview = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'bulk-review', makerVendor: null, excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(blindReview.ok, false);
  });

  it('rejects expired/timezone-less dates, unknown subscription quotas, and >=95% quota caps fail-closed', () => {
    const badPools: ProviderPool[] = [
      {
        id: 'expired-credit',
        vendor: 'openai',
        modelId: 'openai/gpt-5',
        tier: 'bulk-credit',
        remainingUsd: 50,
        expiresAtIso: '2026-12-01T00:00:00Z',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'malformed-date',
        vendor: 'openai',
        modelId: 'openai/gpt-5',
        tier: 'bulk-credit',
        remainingUsd: 50,
        expiresAtIso: 'not-a-date',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'tzless-date',
        vendor: 'openai',
        modelId: 'openai/gpt-5',
        tier: 'bulk-credit',
        remainingUsd: 50,
        expiresAtIso: '2026-12-28T23:59:59',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'non-iso-tz-date',
        vendor: 'openai',
        modelId: 'openai/gpt-5',
        tier: 'bulk-credit',
        remainingUsd: 50,
        expiresAtIso: 'Dec 28 2026 +01:00',
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'null-quota-sub',
        vendor: 'anthropic',
        modelId: 'claude-sonnet-4',
        tier: 'subscription',
        remainingUsd: null,
        expiresAtIso: null,
        weeklyQuotaPct: null,
        enabled: true,
      },
      {
        id: 'out-of-range-quota-sub',
        vendor: 'anthropic',
        modelId: 'claude-sonnet-4',
        tier: 'subscription',
        remainingUsd: null,
        expiresAtIso: null,
        weeklyQuotaPct: 150,
        enabled: true,
      },
      {
        id: 'exhausted-sub',
        vendor: 'anthropic',
        modelId: 'claude-sonnet-4',
        tier: 'subscription',
        remainingUsd: null,
        expiresAtIso: null,
        weeklyQuotaPct: 95,
        enabled: true,
      },
    ];

    const res = selectProviderForTask(
      badPools,
      { taskKind: 'bulk-review', makerVendor: 'google', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(res.ok, false);
    assert.equal(res.skippedReasons.length, 7);

    // Mixing bad/150%/NaN quota pools with a valid pool must skip bad pools without throwing and pick the valid one
    const mixedRes = selectProviderForTask(
      [
        badPools[5], // 150% out-of-range
        { ...badPools[5], id: 'nan-quota-sub', weeklyQuotaPct: Number.NaN },
        {
          id: 'valid-xai',
          vendor: 'xai',
          modelId: 'x-ai/grok-4.7',
          tier: 'payg',
          remainingUsd: 9.37,
          expiresAtIso: null,
          weeklyQuotaPct: null,
          enabled: true,
        },
      ],
      { taskKind: 'bulk-review', makerVendor: 'anthropic', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(mixedRes.ok, true);
    if (mixedRes.ok) {
      assert.equal(mixedRes.selected.id, 'valid-xai');
      assert.equal(mixedRes.skippedReasons.length, 2);
    }
  });

  it('reserves Claude Max subscription for architecture-flagship while protecting it on mechanical tasks when quota >= 35%', () => {
    const archRes = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'architecture-flagship', makerVendor: 'openai', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(archRes.ok, true);
    if (archRes.ok) assert.equal(archRes.selected.id, 'claude-max');

    const strictMech = selectProviderForTask(
      [SAMPLE_POOLS[3]],
      { taskKind: 'coding-mechanical', makerVendor: 'openai', excludeVendors: [], allowSubscriptionFallback: false },
      NOW_MS,
    );
    assert.equal(strictMech.ok, false);

    // Equal-score tie-break is deterministic by code-unit order on pool id
    const tied = selectProviderForTask(
      [
        { id: 'pool-b', vendor: 'xai', modelId: 'x-ai/grok-4.7', tier: 'payg', remainingUsd: 10, expiresAtIso: null, weeklyQuotaPct: null, enabled: true },
        { id: 'pool-a', vendor: 'xai', modelId: 'x-ai/grok-4.7', tier: 'payg', remainingUsd: 10, expiresAtIso: null, weeklyQuotaPct: null, enabled: true },
      ],
      { taskKind: 'coding-mechanical', makerVendor: 'openai', excludeVendors: [], allowSubscriptionFallback: false },
      NOW_MS,
    );
    assert.equal(tied.ok, true);
    if (tied.ok) assert.equal(tied.selected.id, 'pool-a');
  });
});
