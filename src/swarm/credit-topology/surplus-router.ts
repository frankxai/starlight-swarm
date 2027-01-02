/**
 * surplus-router.ts — Zero-dependency multi-harness surplus-harvesting router
 * (`starlight.surplus-harvest-route.v1`).
 *
 * Selects the optimal harness & model family given:
 *   - Task tier (`mechanical | build | ambitious | judgment | verify`)
 *   - Task profile (`coding | reasoning | design`)
 *   - Data class (`1 | 2 | 3`) — strictly keeps Class 1 off `opencode-go/*` (and non-subscription gateways by default)
 *   - Live quota windows across Claude (Fable/Sonnet/Opus), Codex, Antigravity Gemini,
 *     OpenCode TokenPass, OpenCode Go, and Cursor:
 *       * Skips throttled windows (`usedPct >= 85%`)
 *       * Automatically harvests expiring surplus windows (`hoursToReset <= 36h && usedPct < 70%`)
 *   - Strict Maker != Checker canonical model-family separation on `verify` tasks
 *     (fail-closed when maker identity is missing or only same-family windows exist)
 *
 * Pure TypeScript. Zero external dependencies. No network calls.
 */

export const SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION =
  'starlight.surplus-harvest-route.v1' as const;

export const DEFAULT_THROTTLE_THRESHOLD_PCT = 85;
export const DEFAULT_SURPLUS_MAX_HOURS_TO_RESET = 36;
export const DEFAULT_SURPLUS_MAX_USED_PCT = 70;

/** Non-weakenable hard guardrail ceilings (policy overrides may tighten, never loosen). */
export const MAX_THROTTLE_THRESHOLD_PCT = DEFAULT_THROTTLE_THRESHOLD_PCT;
export const MAX_SURPLUS_MAX_HOURS_TO_RESET = DEFAULT_SURPLUS_MAX_HOURS_TO_RESET;
export const MAX_SURPLUS_MAX_USED_PCT = DEFAULT_SURPLUS_MAX_USED_PCT;

export type TaskTier = 'mechanical' | 'build' | 'ambitious' | 'judgment' | 'verify';
export type TaskProfile = 'coding' | 'reasoning' | 'design';
export type DataClass = 1 | 2 | 3;

export type HarnessId =
  | 'claude'
  | 'codex'
  | 'antigravity'
  | 'opencode-tokenpass'
  | 'opencode-go'
  | 'cursor';

export type QuotaWindowKind = 'weekly' | 'session' | 'monthly' | 'credit-pool';

export interface HarnessQuotaWindow {
  id: string;
  harness: HarnessId;
  modelId: string;
  /** Optional explicit model family; always cross-checked against canonical modelId tokens. */
  family?: string;
  windowKind?: QuotaWindowKind;
  /** Percentage of quota already consumed in `[0, 100]`. Values >= 85 are skipped. */
  usedPct: number;
  /** Hours remaining until this quota window resets. Must be finite >= 0. */
  hoursToReset: number;
  /** Task tiers this window is qualified to serve. Defaults to tier heuristics by model/harness. */
  supportedTiers?: readonly TaskTier[];
  /** Task profiles this window excels at. Defaults to profile heuristics by model/harness. */
  supportedProfiles?: readonly TaskProfile[];
  /** Optional explicit data classes permitted. Note: opencode-go/* is ALWAYS blocked on Class 1. */
  allowedDataClasses?: readonly DataClass[];
  enabled?: boolean;
}

export interface SurplusRouteRequest {
  tier: TaskTier;
  profile: TaskProfile;
  dataClass: DataClass;
  /** Required on `verify` tasks (or provide makerModel / makerHarness) to enforce Maker != Checker. */
  makerFamily?: string | null;
  makerModel?: string | null;
  makerHarness?: string | null;
  excludeFamilies?: readonly string[];
  excludeHarnesses?: readonly HarnessId[];
}

export interface SurplusRouterPolicy {
  /** Skip windows with `usedPct >= throttleThresholdPct` (default 85). */
  throttleThresholdPct?: number;
  /** Windows with `hoursToReset <= surplusMaxHoursToReset` qualify for surplus harvest (default 36). */
  surplusMaxHoursToReset?: number;
  /** Windows with `usedPct < surplusMaxUsedPct` qualify for surplus harvest (default 70). */
  surplusMaxUsedPct?: number;
  /**
   * Whether `opencode-tokenpass` gateway windows may serve Data Class 1.
   * Defaults to `false` (keep Class 1 strictly on paid subscription CLIs).
   * Note: `opencode-go/*` is NEVER permitted on Data Class 1 regardless of policy.
   */
  allowTokenPassForDataClass1?: boolean;
}

export type SurplusSkipCode =
  | 'DISABLED'
  | 'INVALID_TELEMETRY'
  | 'EXCLUDED_HARNESS'
  | 'DATA_CLASS_1_OPENCODE_GO_BLOCKED'
  | 'DATA_CLASS_ISOLATION'
  | 'MAKER_CHECKER_CONFLICT'
  | 'UNRESOLVED_CHECKER_FAMILY'
  | 'EXCLUDED_FAMILY'
  | 'UNSUPPORTED_TIER'
  | 'QUOTA_THROTTLED';

export interface SkippedWindowEntry {
  windowId: string;
  harness: string;
  modelId: string;
  code: SurplusSkipCode;
  reason: string;
}

export type SurplusRefusalCode =
  | 'INVALID_REQUEST'
  | 'EMPTY_WINDOWS'
  | 'MISSING_MAKER_IDENTITY'
  | 'NO_INDEPENDENT_CHECKER'
  | 'DATA_CLASS_ISOLATION'
  | 'ALL_WINDOWS_THROTTLED'
  | 'NO_ELIGIBLE_WINDOW';

export type SurplusRouteDecision =
  | {
      schema_version: typeof SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION;
      ok: true;
      selected: HarnessQuotaWindow;
      canonicalFamily: string;
      surplusHarvested: boolean;
      makerCheckerVerified: boolean;
      makerFamily: string | null;
      tier: TaskTier;
      profile: TaskProfile;
      dataClass: DataClass;
      rationale: string;
      skipped: SkippedWindowEntry[];
    }
  | {
      schema_version: typeof SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION;
      ok: false;
      refusalCode: SurplusRefusalCode;
      escalation: 'human-gate' | 'founder-board';
      reason: string;
      skipped: SkippedWindowEntry[];
    };

const VALID_TIERS = new Set<string>(['mechanical', 'build', 'ambitious', 'judgment', 'verify']);
const VALID_PROFILES = new Set<string>(['coding', 'reasoning', 'design']);
const VALID_DATA_CLASSES = new Set<number>([1, 2, 3]);
const VALID_HARNESSES = new Set<string>([
  'claude',
  'codex',
  'antigravity',
  'opencode-tokenpass',
  'opencode-go',
  'cursor',
]);

const SUBSCRIPTION_HARNESSES = new Set<HarnessId>(['claude', 'codex', 'antigravity', 'cursor']);
/**
 * Multi-vendor host, proxy, gateway, and IDE wrapper tokens.
 * These NEVER imply a canonical underlying model family on their own:
 * e.g. `google-vertex-ai/unknown-model` or `aws-bedrock/unknown-model` MUST
 * resolve to `''` (unresolved) so `verify` fails closed on both maker and checker sides.
 */
const MULTI_VENDOR_HOST_TOKENS = new Set([
  'google-vertex-ai',
  'google-ai-studio',
  'vertex-ai',
  'vertex',
  'aws-bedrock',
  'bedrock',
  'azure',
  'azure-ai',
  'openrouter',
  'vercel',
  'litellm',
  'cursor',
  'opencode',
  'opencode-tokenpass',
  'opencode-go',
  'workers-ai',
  'cloudflare',
  'together',
  'fireworks',
  'groq',
  'gateway',
  'us',
  'eu',
]);

const GENERIC_GATEWAY_TOKENS = MULTI_VENDOR_HOST_TOKENS;

const FAMILY_ALIASES: Readonly<Record<string, string>> = {
  anthropic: 'anthropic',
  'anthropic-ai': 'anthropic',
  claude: 'anthropic',
  'claude-code': 'anthropic',
  claudeagent: 'anthropic',
  fable: 'anthropic',
  sonnet: 'anthropic',
  opus: 'anthropic',
  haiku: 'anthropic',
  openai: 'openai',
  codex: 'openai',
  chatgpt: 'openai',
  google: 'google',
  gemini: 'google',
  antigravity: 'google',
  deepseek: 'deepseek',
  'deepseek-ai': 'deepseek',
  amazon: 'amazon',
  ergo: 'amazon',
  nova: 'amazon',
  moonshotai: 'moonshotai',
  moonshot: 'moonshotai',
  kimi: 'moonshotai',
  zai: 'zai',
  'z-ai': 'zai',
  'zai-org': 'zai',
  glm: 'zai',
  xai: 'xai',
  'x-ai': 'xai',
  grok: 'xai',
  clef: 'cloudflare',
  composer: 'composer',
};

function familyFromTokenPrefix(token: string): string | null {
  if (/^claude(?:[-_.]|$)/.test(token) || /^(?:fable|sonnet|opus|haiku)(?:[-_.]|$)/.test(token)) {
    return 'anthropic';
  }
  if (/^(?:gpt-|o[134](?:-|$)|chatgpt-|codex(?:[-_.]|$))/.test(token)) {
    return 'openai';
  }
  if (/^gemini(?:[-_.]|$)/.test(token) || /^antigravity(?:[-_.]|$)/.test(token)) {
    return 'google';
  }
  if (/^deepseek(?:[-_.]|$)/.test(token)) return 'deepseek';
  if (/^(?:ergo|nova)(?:[-_.]|$)/.test(token)) return 'amazon';
  if (/^kimi(?:[-_.]|$)/.test(token)) return 'moonshotai';
  if (/^glm(?:[-_.]|$)/.test(token)) return 'zai';
  if (/^grok(?:[-_.]|$)/.test(token)) return 'xai';
  if (/^clef(?:[-_.]|$)/.test(token)) return 'cloudflare';
  if (/^composer(?:[-_.]|$)/.test(token)) return 'composer';
  return null;
}

function matchCanonicalToken(token: string): string | null {
  if (MULTI_VENDOR_HOST_TOKENS.has(token)) return null;
  if (Object.prototype.hasOwnProperty.call(FAMILY_ALIASES, token)) {
    return FAMILY_ALIASES[token];
  }
  return familyFromTokenPrefix(token);
}

/**
 * Normalize a model ID, vendor name, or harness name into its canonical underlying
 * model family. Returns `''` when no known underlying model family can be resolved
 * (fail-closed: multi-vendor hosts like `google-vertex-ai/unknown-model`, wrapper-only,
 * or unknown identifiers never masquerade as resolved families).
 *
 * Examples:
 *   - `claude-fable-4-7` -> `anthropic`
 *   - `cursor/claude-sonnet-4-6` -> `anthropic`
 *   - `cursor/anthropic.claude-sonnet-4-6` -> `anthropic`
 *   - `cursor/composer-1` -> `composer`
 *   - `vercel/openai/gpt-5.4` -> `openai`
 *   - `codex` -> `openai`
 *   - `antigravity` / `gemini-4-neon` -> `google`
 *   - `google-vertex-ai/gemini-2.5-pro` -> `google`
 *   - `google-vertex-ai/claude-sonnet-4-6` -> `anthropic`
 *   - `google-vertex-ai/unknown-model` -> `''`
 *   - `vercel/amazon/ergo-1.0` -> `amazon`
 *   - `vercel/moonshotai/kimi-k3.1-pro` -> `moonshotai`
 *   - `vercel/zai/glm-5.3` -> `zai`
 *   - `opencode-go/deepseek-v4.1-flash` -> `deepseek`
 *   - `cursor/unknown-model` / `mystery-maker` -> `''`
 */
export function normalizeModelFamily(identifier: string): string {
  if (typeof identifier !== 'string') return '';
  const trimmed = identifier.toLowerCase().trim();
  if (!trimmed) return '';

  // Strip multi-vendor host/gateway slash segments before inspecting underlying model tokens.
  const slashParts = trimmed
    .split(/[/\s]+/)
    .filter((seg) => seg.length > 0 && !MULTI_VENDOR_HOST_TOKENS.has(seg));

  for (let i = slashParts.length - 1; i >= 0; i--) {
    const part = slashParts[i];
    const direct = matchCanonicalToken(part);
    if (direct) return direct;

    const subTokens = part.split(/[.:]+/).filter((tok) => tok.length > 0 && !MULTI_VENDOR_HOST_TOKENS.has(tok));
    for (let j = subTokens.length - 1; j >= 0; j--) {
      const matched = matchCanonicalToken(subTokens[j]);
      if (matched) return matched;
    }
  }

  return '';
}

/**
 * Extract all canonical underlying model families represented by a quota window so
 * gateway or IDE wrappers (`cursor/claude-sonnet-4-6`, `cursor/anthropic.claude-sonnet-4-6`,
 * `vercel/openai/gpt-5`) cannot bypass Maker != Checker.
 *
 * Fail-closed invariant: when a non-empty `modelId` is supplied and cannot be resolved
 * to a canonical underlying model family (e.g. `google-vertex-ai/unknown-model` on
 * `harness: 'antigravity'`), returns `[]` immediately without falling back to harness
 * family inference.
 */
export function extractWindowFamilies(window: Pick<HarnessQuotaWindow, 'modelId' | 'harness' | 'family'>): string[] {
  const hasExplicitModelId = typeof window.modelId === 'string' && window.modelId.trim().length > 0;
  const fromModel = hasExplicitModelId ? normalizeModelFamily(window.modelId) : '';
  if (hasExplicitModelId && !fromModel) {
    return [];
  }

  const found = new Set<string>();
  if (fromModel) found.add(fromModel);

  if (window.family) {
    const fromExplicit = normalizeModelFamily(window.family);
    if (fromExplicit) found.add(fromExplicit);
  }

  // Only harnesses bound to a single underlying vendor (claude -> anthropic, codex -> openai,
  // antigravity -> google) imply a family; multi-model IDE/gateway wrappers (`cursor`,
  // `opencode-tokenpass`, `opencode-go`) do not imply a family on their own.
  const harnessDirect = matchCanonicalToken(String(window.harness ?? '').toLowerCase().trim());
  if (harnessDirect) found.add(harnessDirect);

  return [...found];
}

/**
 * True when any provider, harness, lane, or wrapper segment routes through `opencode-go`
 * (e.g. `opencode-go/...`, `cursor/opencode-go/...`, `vercel/opencode-go/...`,
 * `litellm:opencode-go/...`). Strictly banned for Data Class 1.
 */
export function isOpencodeGoWindow(window: {
  harness?: string;
  modelId?: string;
  family?: string;
  provider?: string;
}): boolean {
  const fields = [window.harness, window.modelId, window.family, window.provider];
  for (const field of fields) {
    if (typeof field !== 'string') continue;
    const lower = field.toLowerCase().trim();
    if (!lower) continue;
    const segments = lower.split(/[/.:\s]+/).filter(Boolean);
    for (const seg of segments) {
      if (
        seg === 'opencode-go' ||
        seg === 'opencode_go' ||
        seg.startsWith('opencode-go-') ||
        seg.startsWith('opencode_go_')
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Resolve router policy while enforcing non-weakenable invariant ceilings:
 *   - throttleThresholdPct <= 85 (skip any window >= 85%)
 *   - surplusMaxUsedPct <= 70 (and <= effective throttleThresholdPct)
 *   - surplusMaxHoursToReset <= 36
 * Overrides may tighten these limits, never loosen them.
 */
function resolvePolicy(policy?: SurplusRouterPolicy): Required<SurplusRouterPolicy> {
  const rawThrottle = policy?.throttleThresholdPct;
  const throttleThresholdPct =
    typeof rawThrottle === 'number' && Number.isFinite(rawThrottle) && rawThrottle > 0
      ? Math.min(rawThrottle, MAX_THROTTLE_THRESHOLD_PCT)
      : DEFAULT_THROTTLE_THRESHOLD_PCT;

  const rawMaxHours = policy?.surplusMaxHoursToReset;
  const surplusMaxHoursToReset =
    typeof rawMaxHours === 'number' && Number.isFinite(rawMaxHours) && rawMaxHours >= 0
      ? Math.min(rawMaxHours, MAX_SURPLUS_MAX_HOURS_TO_RESET)
      : DEFAULT_SURPLUS_MAX_HOURS_TO_RESET;

  const rawMaxUsed = policy?.surplusMaxUsedPct;
  const clampedMaxUsed =
    typeof rawMaxUsed === 'number' && Number.isFinite(rawMaxUsed) && rawMaxUsed > 0
      ? Math.min(rawMaxUsed, MAX_SURPLUS_MAX_USED_PCT)
      : DEFAULT_SURPLUS_MAX_USED_PCT;

  return {
    throttleThresholdPct,
    surplusMaxHoursToReset,
    surplusMaxUsedPct: Math.min(clampedMaxUsed, throttleThresholdPct),
    allowTokenPassForDataClass1: policy?.allowTokenPassForDataClass1 === true,
  };
}

function hasValidTelemetry(window: HarnessQuotaWindow): boolean {
  return (
    Boolean(window) &&
    typeof window === 'object' &&
    typeof window.id === 'string' &&
    window.id.trim().length > 0 &&
    typeof window.modelId === 'string' &&
    window.modelId.trim().length > 0 &&
    VALID_HARNESSES.has(window.harness) &&
    typeof window.usedPct === 'number' &&
    Number.isFinite(window.usedPct) &&
    window.usedPct >= 0 &&
    window.usedPct <= 100 &&
    typeof window.hoursToReset === 'number' &&
    Number.isFinite(window.hoursToReset) &&
    window.hoursToReset >= 0
  );
}

/**
 * Determine whether a quota window qualifies for automatic surplus harvesting
 * (`hoursToReset <= 36h` and `usedPct < 70%`, and strictly below throttle threshold).
 */
export function isSurplusWindow(
  window: HarnessQuotaWindow,
  policy?: SurplusRouterPolicy,
): boolean {
  if (!hasValidTelemetry(window) || window.enabled === false) return false;
  const resolved = resolvePolicy(policy);
  return (
    window.usedPct < resolved.throttleThresholdPct &&
    window.usedPct < resolved.surplusMaxUsedPct &&
    window.hoursToReset <= resolved.surplusMaxHoursToReset
  );
}

function defaultSupportedTiers(window: HarnessQuotaWindow): readonly TaskTier[] {
  const m = window.modelId.toLowerCase();
  if (m.includes('deepseek')) {
    return ['mechanical', 'build', 'verify'];
  }
  if (m.includes('haiku') || m.includes('flash-lite')) {
    return ['mechanical', 'build'];
  }
  if (m.includes('ergo') || m.includes('kimi') || m.includes('glm')) {
    return ['build', 'ambitious', 'judgment', 'verify'];
  }
  // Flagship subscription harnesses (Claude Fable/Sonnet/Opus, Codex, Antigravity Gemini, Cursor)
  return ['mechanical', 'build', 'ambitious', 'judgment', 'verify'];
}

function profileAffinityPenalty(
  window: HarnessQuotaWindow,
  family: string,
  profile: TaskProfile,
): number {
  if (window.supportedProfiles && window.supportedProfiles.length > 0) {
    return window.supportedProfiles.includes(profile) ? 0 : 18;
  }

  const m = window.modelId.toLowerCase();
  if (profile === 'coding') {
    if (family === 'openai' || family === 'amazon' || m.includes('opus') || m.includes('fable') || m.includes('sonnet')) {
      return 0;
    }
    if (family === 'google' || family === 'deepseek' || window.harness === 'cursor') return 4;
    return 10;
  }

  if (profile === 'reasoning') {
    if (family === 'anthropic' || family === 'openai' || family === 'google' || family === 'moonshotai') {
      return 0;
    }
    if (family === 'amazon' || family === 'deepseek') return 6;
    return 10;
  }

  // profile === 'design'
  if (family === 'anthropic' || family === 'google' || family === 'zai' || window.harness === 'cursor') {
    return 0;
  }
  if (family === 'openai') return 5;
  return 12;
}

function tierRolePenalty(
  window: HarnessQuotaWindow,
  family: string,
  tier: TaskTier,
  dataClass: DataClass,
  surplus: boolean,
): number {
  const isWorkhorse = family === 'deepseek';
  const isSubCli = SUBSCRIPTION_HARNESSES.has(window.harness);

  // Surplus windows are harvested proactively across tiers so expiring paid capacity isn't wasted.
  if (surplus) {
    // Prefer paid subscription surplus over free/gateway surplus when both are expiring.
    if (isSubCli) return 0;
    return 4;
  }

  // Non-surplus routing:
  if (tier === 'mechanical' || tier === 'build') {
    // On Class 2/3, default workhorse traffic to DeepSeek to shield paid weekly subscriptions.
    if (dataClass !== 1 && isWorkhorse) return 0;
    if (isSubCli) return dataClass === 1 ? 0 : 25;
    return 12;
  }

  // ambitious / judgment / verify: prioritize flagship / high-intelligence models over cheap workhorses
  if (isWorkhorse) return 35;
  if (isSubCli) return 0;
  return 8; // TokenPass high-intelligence models (Ergo, Kimi, GLM)
}

/**
 * Create a reference multi-harness quota window catalog covering Claude (Fable/Sonnet/Opus),
 * Codex, Antigravity Gemini, OpenCode TokenPass (DeepSeek, Amazon Ergo, Kimi, GLM),
 * OpenCode Go (DeepSeek), and Cursor.
 */
export function createDefaultHarnessCatalog(): HarnessQuotaWindow[] {
  return [
    {
      id: 'claude-fable-weekly',
      harness: 'claude',
      modelId: 'claude-fable-4-7',
      windowKind: 'weekly',
      usedPct: 42,
      hoursToReset: 48,
      supportedTiers: ['mechanical', 'build', 'ambitious', 'judgment', 'verify'],
      supportedProfiles: ['coding', 'reasoning', 'design'],
      enabled: true,
    },
    {
      id: 'claude-sonnet-weekly',
      harness: 'claude',
      modelId: 'claude-sonnet-4-6',
      windowKind: 'weekly',
      usedPct: 45,
      hoursToReset: 48,
      supportedTiers: ['mechanical', 'build', 'ambitious', 'judgment', 'verify'],
      supportedProfiles: ['coding', 'reasoning', 'design'],
      enabled: true,
    },
    {
      id: 'claude-opus-weekly',
      harness: 'claude',
      modelId: 'claude-opus-4-6',
      windowKind: 'weekly',
      usedPct: 55,
      hoursToReset: 48,
      supportedTiers: ['ambitious', 'judgment', 'verify'],
      supportedProfiles: ['coding', 'reasoning', 'design'],
      enabled: true,
    },
    {
      id: 'codex-weekly',
      harness: 'codex',
      modelId: 'openai/gpt-5.4',
      windowKind: 'weekly',
      usedPct: 35,
      hoursToReset: 60,
      supportedTiers: ['mechanical', 'build', 'ambitious', 'judgment', 'verify'],
      supportedProfiles: ['coding', 'reasoning'],
      enabled: true,
    },
    {
      id: 'antigravity-gemini-weekly',
      harness: 'antigravity',
      modelId: 'gemini-4-neon',
      windowKind: 'weekly',
      usedPct: 30,
      hoursToReset: 54,
      supportedTiers: ['mechanical', 'build', 'ambitious', 'judgment', 'verify'],
      supportedProfiles: ['coding', 'reasoning', 'design'],
      enabled: true,
    },
    {
      id: 'opencode-tokenpass-deepseek',
      harness: 'opencode-tokenpass',
      modelId: 'vercel/deepseek/deepseek-v4.1-flash',
      windowKind: 'credit-pool',
      usedPct: 20,
      hoursToReset: 240,
      supportedTiers: ['mechanical', 'build', 'verify'],
      supportedProfiles: ['coding', 'reasoning'],
      enabled: true,
    },
    {
      id: 'opencode-tokenpass-ergo',
      harness: 'opencode-tokenpass',
      modelId: 'vercel/amazon/ergo-1.0',
      windowKind: 'credit-pool',
      usedPct: 25,
      hoursToReset: 240,
      supportedTiers: ['build', 'ambitious', 'judgment', 'verify'],
      supportedProfiles: ['coding'],
      enabled: true,
    },
    {
      id: 'opencode-tokenpass-kimi',
      harness: 'opencode-tokenpass',
      modelId: 'vercel/moonshotai/kimi-k3.1-pro',
      windowKind: 'credit-pool',
      usedPct: 25,
      hoursToReset: 240,
      supportedTiers: ['ambitious', 'judgment', 'verify'],
      supportedProfiles: ['reasoning'],
      enabled: true,
    },
    {
      id: 'opencode-tokenpass-glm',
      harness: 'opencode-tokenpass',
      modelId: 'vercel/zai/glm-5.3',
      windowKind: 'credit-pool',
      usedPct: 25,
      hoursToReset: 240,
      supportedTiers: ['build', 'ambitious', 'judgment', 'verify'],
      supportedProfiles: ['design'],
      enabled: true,
    },
    {
      id: 'opencode-go-deepseek',
      harness: 'opencode-go',
      modelId: 'opencode-go/deepseek-v4.1-flash',
      windowKind: 'weekly',
      usedPct: 15,
      hoursToReset: 72,
      supportedTiers: ['mechanical', 'build'],
      supportedProfiles: ['coding', 'reasoning'],
      allowedDataClasses: [2, 3],
      enabled: true,
    },
    {
      id: 'cursor-weekly',
      harness: 'cursor',
      modelId: 'cursor/claude-sonnet-4-6',
      windowKind: 'weekly',
      usedPct: 38,
      hoursToReset: 72,
      supportedTiers: ['mechanical', 'build', 'ambitious', 'verify'],
      supportedProfiles: ['coding', 'design'],
      enabled: true,
    },
  ];
}

/**
 * Deterministically select the optimal harness & model window for a task.
 *
 * Guarantees:
 *   - Fail-closed on invalid tier/profile/dataClass, empty windows, or missing maker identity on `verify`
 *   - Zero `opencode-go/*` exposure for Data Class 1
 *   - Automatic skipping of throttled windows (`usedPct >= 85%`)
 *   - Automatic harvesting of expiring surplus windows (`hoursToReset <= 36h && usedPct < 70%`)
 *   - Strict Maker != Checker canonical model-family separation on `verify` tasks
 */
export function selectSurplusHarness(
  windows: readonly HarnessQuotaWindow[] | null | undefined,
  request: SurplusRouteRequest | null | undefined,
  policy?: SurplusRouterPolicy,
): SurplusRouteDecision {
  const fail = (
    refusalCode: SurplusRefusalCode,
    reason: string,
    skipped: SkippedWindowEntry[] = [],
    escalation: 'human-gate' | 'founder-board' = 'founder-board',
  ): SurplusRouteDecision => ({
    schema_version: SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION,
    ok: false,
    refusalCode,
    escalation,
    reason,
    skipped,
  });

  if (!request || typeof request !== 'object') {
    return fail('INVALID_REQUEST', 'Surplus route request is missing.');
  }
  if (!VALID_TIERS.has(request.tier)) {
    return fail('INVALID_REQUEST', `Unknown task tier: ${String(request.tier)}.`);
  }
  if (!VALID_PROFILES.has(request.profile)) {
    return fail('INVALID_REQUEST', `Unknown task profile: ${String(request.profile)}.`);
  }
  if (!VALID_DATA_CLASSES.has(request.dataClass)) {
    return fail('INVALID_REQUEST', `Invalid dataClass: ${String(request.dataClass)} (expected 1, 2, or 3).`);
  }
  if (!Array.isArray(windows) || windows.length === 0) {
    return fail('EMPTY_WINDOWS', 'No harness quota windows were supplied.');
  }

  const resolvedPolicy = resolvePolicy(policy);

  // Resolve maker canonical family set for Maker != Checker enforcement.
  // Raw host/wrapper tokens are stripped inside normalizeModelFamily BEFORE matching,
  // so every non-empty return value is a retained canonical underlying model family.
  // On `verify`, an explicit unresolvable makerModel or makerFamily fails closed
  // immediately — never falling back to makerHarness inference.
  const makerFamilies = new Set<string>();
  if (request.tier === 'verify') {
    if (
      typeof request.makerModel === 'string' &&
      request.makerModel.trim().length > 0 &&
      !normalizeModelFamily(request.makerModel)
    ) {
      return fail(
        'MISSING_MAKER_IDENTITY',
        `Verify tier received unresolvable makerModel '${request.makerModel}'; refusing harness fallback to preserve Maker != Checker.`,
        [],
        'human-gate',
      );
    }
    if (
      typeof request.makerFamily === 'string' &&
      request.makerFamily.trim().length > 0 &&
      !normalizeModelFamily(request.makerFamily)
    ) {
      return fail(
        'MISSING_MAKER_IDENTITY',
        `Verify tier received unresolvable makerFamily '${request.makerFamily}'; failing closed to preserve Maker != Checker.`,
        [],
        'human-gate',
      );
    }
  }

  const rawMakerInputs = [request.makerFamily, request.makerModel, request.makerHarness].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  );
  for (const input of rawMakerInputs) {
    const fam = normalizeModelFamily(input);
    if (fam) {
      makerFamilies.add(fam);
    }
  }

  if (request.tier === 'verify' && makerFamilies.size === 0) {
    return fail(
      'MISSING_MAKER_IDENTITY',
      'Verify tier requires a resolvable makerFamily, makerModel, or makerHarness to enforce strict Maker != Checker family separation.',
      [],
      'human-gate',
    );
  }

  const primaryMakerFamily = makerFamilies.size > 0 ? [...makerFamilies][0] : null;
  const excludedFamilies = new Set<string>(
    (request.excludeFamilies ?? [])
      .map((f) => normalizeModelFamily(f))
      .filter((f) => f.length > 0),
  );
  const excludedHarnesses = new Set<string>(request.excludeHarnesses ?? []);

  const skipped: SkippedWindowEntry[] = [];
  const eligible: Array<{
    window: HarnessQuotaWindow;
    canonicalFamily: string;
    surplus: boolean;
    score: number;
  }> = [];

  for (const w of windows) {
    const safeId = typeof w?.id === 'string' && w.id ? w.id : '(unnamed-window)';
    const safeHarness = typeof w?.harness === 'string' ? w.harness : '(unknown)';
    const safeModel = typeof w?.modelId === 'string' ? w.modelId : '(unknown)';

    if (!w || w.enabled === false) {
      skipped.push({
        windowId: safeId,
        harness: safeHarness,
        modelId: safeModel,
        code: 'DISABLED',
        reason: 'Window is disabled.',
      });
      continue;
    }

    if (!hasValidTelemetry(w)) {
      skipped.push({
        windowId: safeId,
        harness: safeHarness,
        modelId: safeModel,
        code: 'INVALID_TELEMETRY',
        reason: `Invalid harness/quota telemetry (usedPct=${String(w.usedPct)}, hoursToReset=${String(w.hoursToReset)}).`,
      });
      continue;
    }

    if (excludedHarnesses.has(w.harness)) {
      skipped.push({
        windowId: w.id,
        harness: w.harness,
        modelId: w.modelId,
        code: 'EXCLUDED_HARNESS',
        reason: `Harness ${w.harness} explicitly excluded by request.`,
      });
      continue;
    }

    // Data Class 1 hard isolation: opencode-go/* is NEVER permitted on Data Class 1.
    if (request.dataClass === 1) {
      if (isOpencodeGoWindow(w)) {
        skipped.push({
          windowId: w.id,
          harness: w.harness,
          modelId: w.modelId,
          code: 'DATA_CLASS_1_OPENCODE_GO_BLOCKED',
          reason: 'Data Class 1 strictly prohibits opencode-go/* pools.',
        });
        continue;
      }
      if (w.harness === 'opencode-tokenpass' && !resolvedPolicy.allowTokenPassForDataClass1) {
        skipped.push({
          windowId: w.id,
          harness: w.harness,
          modelId: w.modelId,
          code: 'DATA_CLASS_ISOLATION',
          reason: 'Data Class 1 stays on paid direct subscription CLIs (opencode-tokenpass disallowed by policy).',
        });
        continue;
      }
    }

    if (w.allowedDataClasses && !w.allowedDataClasses.includes(request.dataClass)) {
      skipped.push({
        windowId: w.id,
        harness: w.harness,
        modelId: w.modelId,
        code: 'DATA_CLASS_ISOLATION',
        reason: `Window ${w.id} does not permit Data Class ${request.dataClass}.`,
      });
      continue;
    }

    const windowFamilies = extractWindowFamilies(w);
    const canonicalFamily = windowFamilies[0] || w.harness;

    // Strict Maker != Checker on verify tasks: require a resolved underlying model family on BOTH sides.
    if (request.tier === 'verify') {
      if (windowFamilies.length === 0) {
        skipped.push({
          windowId: w.id,
          harness: w.harness,
          modelId: w.modelId,
          code: 'UNRESOLVED_CHECKER_FAMILY',
          reason: `Rejected for verify: cannot resolve canonical underlying model family for ${w.modelId} (fail-closed Maker != Checker).`,
        });
        continue;
      }
      const sameFamily = windowFamilies.find((fam) => makerFamilies.has(fam));
      if (sameFamily) {
        skipped.push({
          windowId: w.id,
          harness: w.harness,
          modelId: w.modelId,
          code: 'MAKER_CHECKER_CONFLICT',
          reason: `Rejected for verify: window resolves to maker family '${sameFamily}' (Maker != Checker invariant).`,
        });
        continue;
      }
    }

    const explicitExcludedFam = windowFamilies.find((fam) => excludedFamilies.has(fam));
    if (explicitExcludedFam) {
      skipped.push({
        windowId: w.id,
        harness: w.harness,
        modelId: w.modelId,
        code: 'EXCLUDED_FAMILY',
        reason: `Model family '${explicitExcludedFam}' explicitly excluded by request.`,
      });
      continue;
    }

    const tiers = w.supportedTiers ?? defaultSupportedTiers(w);
    if (!tiers.includes(request.tier)) {
      skipped.push({
        windowId: w.id,
        harness: w.harness,
        modelId: w.modelId,
        code: 'UNSUPPORTED_TIER',
        reason: `Window ${w.id} does not support tier '${request.tier}'.`,
      });
      continue;
    }

    // Quota throttle gate (>= 85% skipped fail-closed, even if close to reset)
    if (w.usedPct >= resolvedPolicy.throttleThresholdPct) {
      skipped.push({
        windowId: w.id,
        harness: w.harness,
        modelId: w.modelId,
        code: 'QUOTA_THROTTLED',
        reason: `Quota throttled at ${w.usedPct}% >= ${resolvedPolicy.throttleThresholdPct}% threshold.`,
      });
      continue;
    }

    const surplus =
      w.usedPct < resolvedPolicy.surplusMaxUsedPct &&
      w.hoursToReset <= resolvedPolicy.surplusMaxHoursToReset;

    // Compute deterministic score (lower is better)
    let score = 0;
    if (surplus) {
      // Automatic surplus harvesting: prioritize expiring capacity (<=36h & <70%) ahead of non-surplus windows.
      score += 0;
      // Soonest reset first (0..10), then lowest usedPct (0..5)
      const resetRatio =
        resolvedPolicy.surplusMaxHoursToReset > 0
          ? w.hoursToReset / resolvedPolicy.surplusMaxHoursToReset
          : 0;
      score += resetRatio * 10;
      score += (w.usedPct / 100) * 5;
      score += tierRolePenalty(w, canonicalFamily, request.tier, request.dataClass, true);
      score += profileAffinityPenalty(w, canonicalFamily, request.profile) * 0.5;
    } else {
      // Non-surplus band starts well above surplus band so eligible surplus windows always harvest first.
      score += 100;
      score += tierRolePenalty(w, canonicalFamily, request.tier, request.dataClass, false);
      score += profileAffinityPenalty(w, canonicalFamily, request.profile);
      score += (w.usedPct / 100) * 15;
    }

    eligible.push({ window: w, canonicalFamily, surplus, score });
  }

  if (eligible.length === 0) {
    const codes = new Set(skipped.map((s) => s.code));
    if (codes.has('QUOTA_THROTTLED')) {
      return fail(
        'ALL_WINDOWS_THROTTLED',
        `All compliant harness windows are throttled at or above ${resolvedPolicy.throttleThresholdPct}% usage.`,
        skipped,
      );
    }
    if (
      request.tier === 'verify' &&
      (codes.has('MAKER_CHECKER_CONFLICT') || codes.has('UNRESOLVED_CHECKER_FAMILY'))
    ) {
      return fail(
        'NO_INDEPENDENT_CHECKER',
        `No verified independent non-${primaryMakerFamily ?? 'maker'} checker window available for verify task.`,
        skipped,
        'human-gate',
      );
    }
    if (
      request.dataClass === 1 &&
      (codes.has('DATA_CLASS_1_OPENCODE_GO_BLOCKED') || codes.has('DATA_CLASS_ISOLATION'))
    ) {
      return fail(
        'DATA_CLASS_ISOLATION',
        'No Data Class 1 compliant harness window available (opencode-go/* and unapproved gateways blocked).',
        skipped,
        'human-gate',
      );
    }
    return fail(
      'NO_ELIGIBLE_WINDOW',
      `No eligible harness window available for tier=${request.tier}, profile=${request.profile}, dataClass=${request.dataClass}.`,
      skipped,
    );
  }

  eligible.sort((a, b) => {
    const diff = a.score - b.score;
    if (diff !== 0) return diff;
    return a.window.id < b.window.id ? -1 : a.window.id > b.window.id ? 1 : 0;
  });

  const best = eligible[0];
  const harvestNote = best.surplus
    ? ` [surplus-harvest: ${best.window.usedPct}% used, ${best.window.hoursToReset}h to reset]`
    : ` [used=${best.window.usedPct}%, reset=${best.window.hoursToReset}h]`;
  const verifyNote =
    request.tier === 'verify' && primaryMakerFamily
      ? ` [maker=${primaryMakerFamily} != checker=${best.canonicalFamily}]`
      : '';

  return {
    schema_version: SURPLUS_HARVEST_ROUTE_SCHEMA_VERSION,
    ok: true,
    selected: best.window,
    canonicalFamily: best.canonicalFamily,
    surplusHarvested: best.surplus,
    makerCheckerVerified: request.tier === 'verify',
    makerFamily: primaryMakerFamily,
    tier: request.tier,
    profile: request.profile,
    dataClass: request.dataClass,
    rationale: `Selected ${best.window.id} (${best.window.harness}:${best.window.modelId}, family=${best.canonicalFamily}) for ${request.tier}/${request.profile}/class-${request.dataClass}${harvestNote}${verifyNote}.`,
    skipped,
  };
}
