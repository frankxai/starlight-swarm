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

  it('enforces maker != checker vendor exclusion across aliases (codex -> openai)', () => {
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
    assert.equal(normalizeVendorFamily('google-ai-studio/gemini-2.5-pro'), 'google');
    assert.equal(normalizeVendorFamily('z-ai/glm-5'), 'zai');
  });

  it('reserves Claude Max subscription for architecture-flagship while protecting it on mechanical tasks when quota >= 35%', () => {
    const archRes = selectProviderForTask(
      SAMPLE_POOLS,
      { taskKind: 'architecture-flagship', makerVendor: 'openai', excludeVendors: [], allowSubscriptionFallback: true },
      NOW_MS,
    );
    assert.equal(archRes.ok, true);
    if (archRes.ok) assert.equal(archRes.selected.id, 'claude-max');

    // Only subscription left with quota >= 35% and allowSubscriptionFallback=false -> fails closed
    const strictMech = selectProviderForTask(
      [SAMPLE_POOLS[3]],
      { taskKind: 'coding-mechanical', makerVendor: 'openai', excludeVendors: [], allowSubscriptionFallback: false },
      NOW_MS,
    );
    assert.equal(strictMech.ok, false);
  });
});
