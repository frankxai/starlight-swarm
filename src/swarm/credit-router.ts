/**
 * credit-router.ts — Capital-aware multi-provider inference allocator (`starlight.credit-route.v1`).
 *
 * Enforces deterministic cost & quota discipline across Cloudflare System-One decision models
 * (`clef-flash`, `clef-2`), expiring prepaid API credits (e.g., OpenAI $200 before Dec 28),
 * renewing gateway passes (Vercel Token Pass $150), pay-as-you-go pools, and weekly-capped
 * coding subscriptions (Claude Max), while preserving strict Maker != Checker independence.
 */
import { z } from 'zod';

export const CREDIT_ROUTE_SCHEMA_VERSION = 'starlight.credit-route.v1' as const;
const EXPIRY_PRIORITY_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;
const SUBSCRIPTION_PROTECT_PCT = 35;
const SUBSCRIPTION_HARD_STOP_PCT = 95;
const STRICT_ISO_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export const providerPoolTierSchema = z.enum(['edge-decision', 'bulk-credit', 'subscription', 'payg']);
export type ProviderPoolTier = z.infer<typeof providerPoolTierSchema>;

export const creditTaskKindSchema = z.enum([
  'triage',
  'visual-qa',
  'bulk-review',
  'coding-mechanical',
  'architecture-flagship',
]);
export type CreditTaskKind = z.infer<typeof creditTaskKindSchema>;

export const providerPoolSchema = z
  .object({
    id: z.string().min(1),
    vendor: z.string().min(1),
    modelId: z.string().min(1),
    tier: providerPoolTierSchema,
    remainingUsd: z.number().nonnegative().nullable().default(null),
    expiresAtIso: z.string().min(1).nullable().default(null),
    weeklyQuotaPct: z.custom<number | null>((v) => v === null || typeof v === 'number').nullable().default(null),
    enabled: z.boolean().default(true),
  })
  .strict();
export type ProviderPool = z.infer<typeof providerPoolSchema>;

export const creditTaskSchema = z
  .object({
    taskKind: creditTaskKindSchema,
    makerVendor: z.string().min(1).nullable().default(null),
    excludeVendors: z.array(z.string().min(1)).default([]),
    allowSubscriptionFallback: z.boolean().default(true),
  })
  .strict();
export type CreditTask = z.infer<typeof creditTaskSchema>;

const VENDOR_ALIASES: Record<string, string> = {
  'google-ai-studio': 'google',
  'google-vertex-ai': 'google',
  'vertex-ai': 'google',
  gemini: 'google',
  antigravity: 'google',
  'x-ai': 'xai',
  grok: 'xai',
  'zai-org': 'zai',
  'z-ai': 'zai',
  'deepseek-ai': 'deepseek',
  'anthropic-ai': 'anthropic',
  claude: 'anthropic',
  'claude-code': 'anthropic',
  codex: 'openai',
};

function vendorFromModelPrefix(tail: string): string | null {
  if (/^(gpt-|o[134]-|o[134]$|chatgpt-|codex-)/.test(tail)) return 'openai';
  if (/^claude/.test(tail)) return 'anthropic';
  if (/^gemini/.test(tail)) return 'google';
  if (/^grok/.test(tail)) return 'xai';
  if (/^glm-/.test(tail)) return 'zai';
  if (/^deepseek/.test(tail)) return 'deepseek';
  if (/^kimi/.test(tail)) return 'moonshotai';
  return null;
}

export function normalizeVendorFamily(vendorOrModel: string): string {
  const parts = vendorOrModel.toLowerCase().trim().split('/').filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length === 1) {
    const direct = VENDOR_ALIASES[parts[0]] ?? vendorFromModelPrefix(parts[0]);
    if (direct) return direct;
    for (const tok of parts[0].split(/[.:]+/).filter(Boolean)) {
      const m = VENDOR_ALIASES[tok] ?? vendorFromModelPrefix(tok);
      if (m) return m;
    }
    return parts[0];
  }
  // Check any explicit vendor segment (ignoring routing wrappers like custom-*, vercel, openrouter, models)
  const tail = parts[parts.length - 1];
  const byPrefix = vendorFromModelPrefix(tail);
  const candidate = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  if (VENDOR_ALIASES[candidate]) return VENDOR_ALIASES[candidate];
  if (parts[0] in VENDOR_ALIASES) return VENDOR_ALIASES[parts[0]];
  if (parts[0] === 'openai' || parts[0] === 'anthropic' || parts[0] === 'google' || parts[0] === 'deepseek' || parts[0] === 'xai' || parts[0] === 'zai') {
    return parts[0];
  }
  return byPrefix ?? candidate;
}

function poolVendors(pool: ProviderPool): string[] {
  const v = normalizeVendorFamily(pool.vendor);
  const m = normalizeVendorFamily(pool.modelId);
  const lower = pool.modelId.toLowerCase();
  const slashSegs = lower.split('/').filter(Boolean);
  const allTokens = lower.split(/[/.:]+/).filter(Boolean);
  const mapped = [...slashSegs, ...allTokens].map((s) => VENDOR_ALIASES[s] ?? vendorFromModelPrefix(s) ?? s);
  return [...new Set([v, m, ...mapped].filter(Boolean))];
}

export type CreditRouteDecision =
  | {
      schema_version: typeof CREDIT_ROUTE_SCHEMA_VERSION;
      ok: true;
      selected: ProviderPool;
      normalizedVendor: string;
      rationale: string;
      skippedReasons: string[];
    }
  | {
      schema_version: typeof CREDIT_ROUTE_SCHEMA_VERSION;
      ok: false;
      reason: string;
      skippedReasons: string[];
    };

export function selectProviderForTask(
  rawPools: readonly ProviderPool[],
  rawTask: CreditTask,
  nowMs = Date.now(),
): CreditRouteDecision {
  const pools = z.array(providerPoolSchema).parse(rawPools);
  const task = creditTaskSchema.parse(rawTask);

  const excluded = new Set<string>(
    [
      ...(task.makerVendor ? [normalizeVendorFamily(task.makerVendor)] : []),
      ...task.excludeVendors.map(normalizeVendorFamily),
    ].filter(Boolean),
  );

  if (task.taskKind === 'bulk-review' && excluded.size === 0) {
    return {
      schema_version: CREDIT_ROUTE_SCHEMA_VERSION,
      ok: false,
      reason: 'bulk-review requires makerVendor or excludeVendors to enforce Maker != Checker independence',
      skippedReasons: [],
    };
  }

  const skippedReasons: string[] = [];
  const eligible: ProviderPool[] = [];

  for (const pool of pools) {
    if (!pool.enabled) {
      skippedReasons.push(`${pool.id}: disabled`);
      continue;
    }
    const families = poolVendors(pool);
    const conflict = families.find((f) => excluded.has(f));
    if (conflict) {
      skippedReasons.push(`${pool.id}: excluded vendor (${conflict})`);
      continue;
    }
    if (pool.expiresAtIso !== null) {
      const exp = Date.parse(pool.expiresAtIso);
      if (!STRICT_ISO_TZ_RE.test(pool.expiresAtIso) || !Number.isFinite(exp)) {
        skippedReasons.push(`${pool.id}: invalid or timezone-less expiresAtIso (${pool.expiresAtIso})`);
        continue;
      }
      if (exp <= nowMs) {
        skippedReasons.push(`${pool.id}: expired at ${pool.expiresAtIso}`);
        continue;
      }
    }
    if (pool.tier === 'subscription') {
      if (pool.weeklyQuotaPct === null || !Number.isFinite(pool.weeklyQuotaPct) || pool.weeklyQuotaPct < 0 || pool.weeklyQuotaPct > 100) {
        skippedReasons.push(`${pool.id}: invalid or out-of-range subscription weeklyQuotaPct (${pool.weeklyQuotaPct})`);
        continue;
      }
      const pct = pool.weeklyQuotaPct;
      if (pct >= SUBSCRIPTION_HARD_STOP_PCT) {
        skippedReasons.push(`${pool.id}: subscription quota ${pct}% >= ${SUBSCRIPTION_HARD_STOP_PCT}%`);
        continue;
      }
      if (task.taskKind !== 'architecture-flagship' && pct >= SUBSCRIPTION_PROTECT_PCT && !task.allowSubscriptionFallback) {
        skippedReasons.push(`${pool.id}: subscription protected at ${pct}%`);
        continue;
      }
    } else if ((pool.remainingUsd ?? 0) <= 0) {
      skippedReasons.push(`${pool.id}: $0 remaining credit`);
      continue;
    }
    eligible.push(pool);
  }

  if (!eligible.length) {
    return {
      schema_version: CREDIT_ROUTE_SCHEMA_VERSION,
      ok: false,
      reason: 'no eligible non-excluded provider pool with remaining credit/quota',
      skippedReasons,
    };
  }

  const scorePool = (p: ProviderPool): number => {
    const expMs = p.expiresAtIso ? Date.parse(p.expiresAtIso) : Number.POSITIVE_INFINITY;
    const isExpiringSoon = Number.isFinite(expMs) && expMs - nowMs <= EXPIRY_PRIORITY_WINDOW_MS;

    if (task.taskKind === 'triage' || task.taskKind === 'visual-qa') {
      if (p.tier === 'edge-decision') return 0;
      if (p.tier === 'bulk-credit') return isExpiringSoon ? 10 : 20;
      if (p.tier === 'payg') return 30;
      return 100;
    }

    if (task.taskKind === 'architecture-flagship') {
      if (p.tier === 'subscription') return 5 + (p.weeklyQuotaPct ?? 0) / 100;
      if (p.tier === 'bulk-credit') return isExpiringSoon ? 10 : 20;
      if (p.tier === 'payg') return 30;
      return 90;
    }

    // bulk-review & coding-mechanical: burn expiring credits before monthly cycles, shield subscriptions
    if (p.tier === 'bulk-credit') {
      if (isExpiringSoon) return 0 + (expMs - nowMs) / EXPIRY_PRIORITY_WINDOW_MS;
      return 15;
    }
    if (p.tier === 'payg') return 30;
    if (p.tier === 'edge-decision') return 50;
    const pct = p.weeklyQuotaPct ?? 0;
    return pct >= SUBSCRIPTION_PROTECT_PCT ? 95 + pct / 100 : 70 + pct / 100;
  };

  const ranked = [...eligible].sort((a, b) => {
    const diff = scorePool(a) - scorePool(b);
    if (diff !== 0) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const selected = ranked[0];
  const primaryFamily = normalizeVendorFamily(selected.modelId) || normalizeVendorFamily(selected.vendor);
  const expMs = selected.expiresAtIso ? Date.parse(selected.expiresAtIso) : Number.POSITIVE_INFINITY;
  const expiringTag =
    Number.isFinite(expMs) && expMs - nowMs <= EXPIRY_PRIORITY_WINDOW_MS
      ? ` (expiring soon: ${selected.expiresAtIso})`
      : '';

  return {
    schema_version: CREDIT_ROUTE_SCHEMA_VERSION,
    ok: true,
    selected,
    normalizedVendor: primaryFamily,
    rationale: `Selected ${selected.id} [${selected.tier}, model=${selected.modelId}] for ${task.taskKind}${expiringTag}`,
    skippedReasons,
  };
}
