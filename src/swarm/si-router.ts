/**
 * si-router.ts — Deterministic `/si` v2 Frontier Intent & Topology Router.
 *
 * Composes proven harness engineering patterns across the estate:
 *   - OmO (Atlas / Prometheus / Sisyphus): Planning -> Execution -> Bounded Boulder completion
 *   - Ruflo v3: Selectable swarm topologies + mechanical pre-execution guardrails
 *   - Frontier GitHub Harnesses: Progressive disclosure (hard cap of 3 skills),
 *     strict Zod schemas, fail-closed Doctrine 0 human gates, and maker != checker.
 *
 * Zero network calls, <1ms deterministic routing. Outputs validate against Zod before return.
 */

import { z } from 'zod';
import {
  classifyPipeline,
  getPipeline,
  siPipelineIdSchema,
} from './pipeline-registry';
import type { CanonicalPipelineId, SiPipelineId } from './pipeline-registry';

export const SI_ROUTE_SCHEMA_VERSION = 'starlight.si-route.v2' as const;

export const siModeSchema = z.enum(['think', 'ship', 'sweep', 'launch']);
export type SiMode = z.infer<typeof siModeSchema>;

export const siLaneSchema = z.enum(['mechanical', 'composition', 'flagship']);
export type SiLane = z.infer<typeof siLaneSchema>;

export const siTopologySchema = z.enum([
  'single-reasoner',
  'staged-pipeline',
  'parallel-fanout',
  'gated-release',
]);
export type SiTopology = z.infer<typeof siTopologySchema>;

export const siSpecialistIdSchema = z.enum([
  'scout',
  'architect',
  'builder',
  'visual-qa',
  'gate-reviewer',
  'steward',
]);
export type SiSpecialistId = z.infer<typeof siSpecialistIdSchema>;

export const siModelTierSchema = z.enum(['flash_lite', 'flash', 'inherit', 'pro']);
export type SiModelTier = z.infer<typeof siModelTierSchema>;

export const siHumanGateSchema = z.enum([
  'money',
  'credentials',
  'dns',
  'external-send',
  'frank-paths',
  'destructive',
]);
export type SiHumanGate = z.infer<typeof siHumanGateSchema>;

export const siSpecialistAssignmentSchema = z
  .object({
    id: siSpecialistIdSchema,
    model: siModelTierSchema,
    workspace: z.enum(['inherit', 'branch', 'share']),
    read_only: z.boolean(),
    role_brief: z.string().min(1),
  })
  .strict();
export type SiSpecialistAssignment = z.infer<typeof siSpecialistAssignmentSchema>;

export const siRoutePlanSchema = z
  .object({
    schema_version: z.literal(SI_ROUTE_SCHEMA_VERSION),
    ask: z.string().min(1),
    mode: siModeSchema,
    lane: siLaneSchema,
    pipeline: siPipelineIdSchema,
    topology: siTopologySchema,
    workflow_script: z
      .enum([
        'workflows/antigravity/si_brief.py',
        'workflows/antigravity/si_pr_drain.py',
        'workflows/antigravity/si_ship.py',
        'workflows/antigravity/si_pipeline_audit.py',
        'workflows/antigravity/si_skill_eval.py',
        'workflows/antigravity/si_brand_roadmap.py',
      ])
      .nullable(),
    skills: z.array(z.string().min(1)).min(1).max(3),
    deterministic_prefilters: z.array(z.string().min(1)).min(1),
    specialists: z.array(siSpecialistAssignmentSchema).min(1).max(6),
    human_gates: z.array(siHumanGateSchema),
    verification_gates: z.array(z.string().min(1)).min(1),
    boulder_exit_criteria: z.array(z.string().min(1)).min(1),
    max_repair_rounds: z.number().int().min(0).max(2),
    maker_checker_rule: z.string().min(1),
    estimated_cost_tier: z.enum(['minimal', 'low', 'medium', 'high']),
  })
  .strict();

export type SiRoutePlan = z.infer<typeof siRoutePlanSchema>;

export interface SpecialistSpec {
  id: SiSpecialistId;
  defaultModel: SiModelTier;
  workspace: 'inherit' | 'branch' | 'share';
  readOnly: boolean;
  summary: string;
}

/** Six permanent specialist archetypes used across all /si topologies. */
export const SPECIALIST_CATALOG: Record<SiSpecialistId, SpecialistSpec> = {
  scout: {
    id: 'scout',
    defaultModel: 'flash',
    workspace: 'inherit',
    readOnly: true,
    summary: 'Recon across local git trees, GitHub orgs, live sitemaps, and Second Brain vaults.',
  },
  architect: {
    id: 'architect',
    defaultModel: 'pro',
    workspace: 'inherit',
    readOnly: true,
    summary: 'Checks TRUTH.md/OBJECTIVES.md, cuts scope creep, and produces the exact spec + checks.',
  },
  builder: {
    id: 'builder',
    defaultModel: 'inherit',
    workspace: 'branch',
    readOnly: false,
    summary: 'Implements changes and unit tests inside an isolated git branch and opens a draft PR.',
  },
  'visual-qa': {
    id: 'visual-qa',
    defaultModel: 'flash',
    workspace: 'inherit',
    readOnly: true,
    summary: 'Audits responsive viewports (375/768/1440px), accessibility, and anti-slop rules.',
  },
  'gate-reviewer': {
    id: 'gate-reviewer',
    defaultModel: 'pro',
    workspace: 'inherit',
    readOnly: true,
    summary: 'Independent exact-SHA security/correctness audit and pr-gate.mjs sign-off.',
  },
  steward: {
    id: 'steward',
    defaultModel: 'flash',
    workspace: 'inherit',
    readOnly: false,
    summary: 'Records OPS-LEDGER/handovers, memory atoms, Notion mirror sync, and hygiene cleanup.',
  },
};

const HUMAN_GATE_RULES: Array<{ gate: SiHumanGate; pattern: RegExp }> = [
  { gate: 'money', pattern: /\b(checkouts?|polar|stripe|prices?|pricing|billing|invoices?|refunds?|wallets?|payouts?|spend)\b/i },
  {
    gate: 'credentials',
    pattern:
      /\b(secrets?|api[- ]?keys?|(?:api|auth|access|refresh|session|bearer|github|vercel|polar|stripe|resend|npm|secret)[- ]?tokens?|(?:rotate|revoke|leak|expose|store|print|copy|leak(?:ing)?)\s+tokens?|token|oauth|credentials?|\.env|passwords?)\b/i,
  },
  { gate: 'dns', pattern: /\b(dns|ionos|nameservers?|domain cutover|cnames?|a records?)\b/i },
  {
    gate: 'external-send',
    pattern:
      /\b(emails?|newsletters?|tweets?|post to|publish(?:ing)?\s+(?:social|to\s+social|(?:the|a)\s+newsletter)|slack dms?|send(?:s|ing)?\s+(?:messages?|emails?|newsletters?|updates?|blasts?)|send(?:s|ing)?\s+(?:it|this|that)\s+to\s+(?:every\s+)?(?:customers?|subscribers?|clients?|users?|everyone|public))\b/i,
  },
  { gate: 'frank-paths', pattern: /\b(github workflows?|\.github\/workflows|package\.json|lockfiles?|auth|legal|contracts?)\b/i },
  { gate: 'destructive', pattern: /\b(deletes?|deleting|archives?|archiving|drops?|dropping|force[- ]?push(?:ing)?|rm -rf|wipes?|wiping|purges?|purging)\b/i },
];

interface SkillRule {
  pattern: RegExp;
  skills: string[];
}

const SKILL_RULES: SkillRule[] = [
  { pattern: /\b(pr|pull request|drain|merge|review|signoff|agent-ready|ax)\b/i, skills: ['starlight-pr-review-ship', 'run-workflow', 'gstack-cso'] },
  { pattern: /\b(ui|ux|design|slop|page|website|hero|brand|landing|studio|visual)\b/i, skills: ['refero-design', 'impeccable', 'emil-design-eng'] },
  { pattern: /\b(video|trailer|animation|motion|hyperframes|caption|reel)\b/i, skills: ['hyperframes', 'hyperframes-animation', 'media-use'] },
  { pattern: /\b(worker|cloudflare|wrangler|durable object|d1|r2|kv|edge)\b/i, skills: ['cloudflare', 'workers-best-practices', 'wrangler'] },
  { pattern: /\b(notion|second brain|vault|knowledge|memory)\b/i, skills: ['notion-operating-system', 'starlight-memory'] },
  { pattern: /\b(launch|pack|checkout|polar|stripe|product|g[0-5]|release)\b/i, skills: ['gstack-cso', 'gstack-qa', 'verification-loop'] },
  { pattern: /\b(qa|perf|lighthouse|security|audit|bug|debug|fix)\b/i, skills: ['gstack-qa', 'gstack-cso', 'web-perf'] },
  { pattern: /\b(status|brief|overview|health|pulse|cockpit|sweep|estate)\b/i, skills: ['run-workflow', 'ops-health'] },
  { pattern: /\b(plan|strategy|should we|compare|decide|architecture|moonshot)\b/i, skills: ['gstack-plan-ceo-review', 'grill-me'] },
];

const NEGATED_CLAUSE_RE =
  /\b(?:without|do not|don't|never)\s+(?:touching|touch|modifying|modify|changing|change|editing|edit|mutating|mutate|running|executing|deploying|deploy|sending|send|publishing|publish|deleting|delete|rotating|rotate)\s+(?:(?!\b(?:and|or|but|then|while|plus|instead|except|unless|just|so|send|publish|email|tweet|post|delete|rotate|deploy|edit|modify)\b)[^,.;!?])+/gi;

const READ_ONLY_INTENT_RE =
  /^(?:audit|review|inspect|read|check|analyze|analyse|explain|compare|summarize|list|show)\b/i;

const MUTATING_VERB_RE =
  /\b(launch|activate|enable|wire|set|update|change|rotate|create|upload|cut|deletes?|deleting|archives?|archiving|drops?|dropping|remove|publish(?:ing)?|sends?|sending|emails?|tweets?|posts?|pays?|charges?|refunds?|merge|edit|modify|deploy|execute|wipes?|purges?|force[- ]?push)\b/i;

function stripNegatedClauses(ask: string): string {
  return ask.replace(NEGATED_CLAUSE_RE, ' ').replace(/\s+/g, ' ').trim();
}

export function detectHumanGates(ask: string): SiHumanGate[] {
  const effective = stripNegatedClauses(ask);
  const isPureReadOnlyAudit =
    READ_ONLY_INTENT_RE.test(effective) && !MUTATING_VERB_RE.test(effective);
  if (isPureReadOnlyAudit) {
    return [];
  }
  const gates: SiHumanGate[] = [];
  for (const rule of HUMAN_GATE_RULES) {
    if (rule.pattern.test(effective)) gates.push(rule.gate);
  }
  return gates;
}

function classifyMode(ask: string): SiMode {
  const effective = stripNegatedClauses(ask);
  const isQuestion =
    /^(should (we|i)|can (we|i)|could (we|i)|would (we|i)|is (it|this)|which|what|why|how|compare|advise|recommend|explain)\b/i.test(
      effective,
    ) ||
    (/\b(should (we|i)|compare|vs\.?|advise|recommend)\b/i.test(effective) && effective.endsWith('?'));
  if (isQuestion && !/\b(execute|run now|do it)\b/i.test(effective)) {
    return 'think';
  }
  const isPureReadOnlyAudit =
    READ_ONLY_INTENT_RE.test(effective) && !MUTATING_VERB_RE.test(effective);
  if (
    !isPureReadOnlyAudit &&
    /\b(launch(?!\s+(?:trailer|video|reel|copy|post|blog|page|hero)\b)|go[- ]?live|checkout|polar|stripe|release|g[0-5]|sell|pack release)\b/i.test(effective)
  ) {
    return 'launch';
  }
  if (/\b(status|brief|overview|health|pulse|drain|sweep|triage|all \d+|across all|18|24 sites|audit|review|inspect)\b/i.test(effective)) {
    return 'sweep';
  }
  if (/\b(build|create|implement|fix|refactor|ship|migrate|write|elevate|redesign|wire|add|upgrade|clean)\b/i.test(effective)) {
    return 'ship';
  }
  return 'think';
}

function classifyLane(ask: string, mode: SiMode, override?: SiLane): SiLane {
  if (override) return override;
  if (/\b(flagship|new brand|new site|overhaul|redesign|moonshot|architecture|launch)\b/i.test(ask) || mode === 'launch') {
    return 'flagship';
  }
  if (/\b(typo|bump|status|brief|rename|lint|single|quick|check)\b/i.test(ask) || mode === 'think') {
    return 'mechanical';
  }
  return 'composition';
}

function selectSkills(ask: string, mode: SiMode, pipeline: SiPipelineId): string[] {
  const picked: string[] = [];
  for (const rule of SKILL_RULES) {
    if (rule.pattern.test(ask)) {
      for (const s of rule.skills) {
        if (!picked.includes(s)) picked.push(s);
        if (picked.length === 3) return picked;
      }
    }
  }
  if (picked.length === 0) {
    if (pipeline !== 'general' && mode !== 'think') {
      return getPipeline(pipeline as CanonicalPipelineId).canonicalSkills.slice(0, 3);
    }
    if (mode === 'think') return ['gstack-plan-ceo-review'];
    if (mode === 'sweep') return ['run-workflow', 'starlight-pr-review-ship'];
    if (mode === 'launch') return ['gstack-cso', 'gstack-qa', 'verification-loop'];
    return ['gstack-plan-eng-review', 'verification-loop'];
  }
  return picked.slice(0, 3);
}

function assignSpecialist(
  id: SiSpecialistId,
  roleBrief: string,
  modelOverride?: SiModelTier,
): SiSpecialistAssignment {
  const spec = SPECIALIST_CATALOG[id];
  return {
    id,
    model: modelOverride ?? spec.defaultModel,
    workspace: spec.workspace,
    read_only: spec.readOnly,
    role_brief: roleBrief,
  };
}

function selectWorkflowAndTopology(ask: string, mode: SiMode, lane: SiLane): {
  topology: SiTopology;
  workflowScript: SiRoutePlan['workflow_script'];
  specialists: SiSpecialistAssignment[];
  verificationGates: string[];
  boulderExitCriteria: string[];
  maxRepairRounds: number;
  costTier: SiRoutePlan['estimated_cost_tier'];
} {
  if (mode === 'think') {
    return {
      topology: 'single-reasoner',
      workflowScript: null,
      specialists: [
        assignSpecialist('scout', 'Verify live local files and estate truth before recommending.'),
      ],
      verificationGates: ['Facts grounded in TRUTH.md, current repo files, or live command output'],
      boulderExitCriteria: ['Clear recommendation with tradeoffs and concrete next command'],
      maxRepairRounds: 0,
      costTier: 'minimal',
    };
  }

  if (mode === 'sweep') {
    const isPrDrain = /\b(pr|pull request|drain|review|signoff|agent-ready|ax)\b/i.test(ask);
    const isSkillEval = !isPrDrain && /\b(skill\.md|skills?|skill-rules|prun(?:e|ing)|census|lint-skills)\b/i.test(ask);
    const isBrandRoadmap = !isPrDrain && !isSkillEval && /\b(brand roadmap|featuremap|brands?)\b/i.test(ask);
    const isPipelineAudit = !isPrDrain && !isSkillEval && !isBrandRoadmap && /\b(pipelines?|readiness)\b/i.test(ask);
    const workflowScript: SiRoutePlan['workflow_script'] = isPrDrain
      ? 'workflows/antigravity/si_pr_drain.py'
      : isSkillEval
        ? 'workflows/antigravity/si_skill_eval.py'
        : isBrandRoadmap
          ? 'workflows/antigravity/si_brand_roadmap.py'
          : isPipelineAudit
            ? 'workflows/antigravity/si_pipeline_audit.py'
            : 'workflows/antigravity/si_brief.py';
    const specialists: SiSpecialistAssignment[] = isPrDrain
      ? [
          assignSpecialist('scout', 'Collect open non-draft PR heads and CI check status.'),
          assignSpecialist('gate-reviewer', 'Run exact-SHA cross-harness review and pr-gate.mjs checks.', 'flash'),
          assignSpecialist('steward', 'Record verified SHAs and gate outcomes in OPS-LEDGER.'),
        ]
      : [
          assignSpecialist('scout', 'Gather live property pulse, human-gate, and fleet census facts.'),
          assignSpecialist('steward', 'Synthesize founder brief and flag any broken or held items.'),
        ];
    return {
      topology: 'parallel-fanout',
      workflowScript,
      specialists,
      verificationGates: isPrDrain
        ? ['Exact headRefOid read', 'maker != checker verified', 'pr-gate.mjs verify green']
        : ['Live pulse files read', 'Zero fabricated counts'],
      boulderExitCriteria: isPrDrain
        ? ['Every target PR audited and either merged (if clean & non-FRANK_PATHS) or tagged with exact blocker']
        : ['Structured cockpit JSON printed with top 3 actions and open founder gates'],
      maxRepairRounds: 1,
      costTier: 'low',
    };
  }

  if (mode === 'launch') {
    return {
      topology: 'gated-release',
      workflowScript: 'workflows/antigravity/si_ship.py',
      specialists: [
        assignSpecialist('architect', 'Validate G0-G4 claims, pricing evidence, and release gate checklist.'),
        assignSpecialist('builder', 'Package deterministic ZIP/build artifacts and SHA-256 receipts on draft branch.'),
        assignSpecialist('visual-qa', 'Verify live preview routes, mobile 375/768/1440px layout, and zero console errors.'),
        assignSpecialist('gate-reviewer', 'Run gstack-cso security check and exact-SHA pr-gate.mjs sign-off.'),
        assignSpecialist('steward', 'Prepare FRANK-GATES 1-click packet; stop fail-closed before G5 money activation.'),
      ],
      verificationGates: [
        'G0-G4 release evidence complete',
        'gstack-cso + gstack-qa pass',
        'Doctrine 0 G5 money gate staged for human approval',
      ],
      boulderExitCriteria: [
        'Verified artifact SHA-256 + draft PR green + human gate packet ready without touching live spend/checkout',
      ],
      maxRepairRounds: 2,
      costTier: 'high',
    };
  }

  // mode === 'ship'
  const needsVisualQa = /\b(ui|ux|design|page|website|hero|brand|landing|studio|visual|slop|preview)\b/i.test(ask) || lane === 'flagship';
  const specialists: SiSpecialistAssignment[] = [
    assignSpecialist('architect', 'Check TRUTH.md and author crisp spec + acceptance checks.', lane === 'mechanical' ? 'flash' : 'pro'),
    assignSpecialist('builder', 'Implement minimal code and tests in isolated branch workspace.'),
  ];
  if (needsVisualQa) {
    specialists.push(assignSpecialist('visual-qa', 'Verify 375/768/1440px responsive layout, a11y, and anti-slop gates.'));
  }
  specialists.push(assignSpecialist('gate-reviewer', 'Run independent exact-SHA review and tests before opening draft PR.'));

  return {
    topology: 'staged-pipeline',
    workflowScript: 'workflows/antigravity/si_ship.py',
    specialists,
    verificationGates: [
      'Typecheck + unit tests pass on final head',
      ...(needsVisualQa ? ['Visual/mobile QA + anti-slop pass on preview/local server'] : []),
      'Draft PR opened; maker != checker preserved for merge',
    ],
    boulderExitCriteria: [
      'Clean branch + passing test suite + draft PR URL + zero unrelated edits',
    ],
    maxRepairRounds: 2,
    costTier: lane === 'flagship' ? 'high' : 'medium',
  };
}

/**
 * Deterministically routes any plain-language /si request into a strictly typed execution plan.
 * Fails closed on empty input.
 */
export function routeSiAsk(
  ask: string,
  options: { laneOverride?: SiLane; makerHarness?: string } = {},
): SiRoutePlan {
  const trimmed = ask.trim();
  if (!trimmed) {
    throw new Error('ask must be a non-empty string');
  }
  const mode = classifyMode(trimmed);
  const lane = classifyLane(trimmed, mode, options.laneOverride);
  const pipeline = classifyPipeline(trimmed);
  const humanGates = detectHumanGates(trimmed);
  const skills = selectSkills(trimmed, mode, pipeline);
  const deterministicPrefilters =
    pipeline === 'general'
      ? [
          'Verify repo/worktree lane via verify-lane.mjs',
          'Ground claims in C:/Users/frank/starlight/TRUTH.md before execution',
        ]
      : getPipeline(pipeline).deterministicPrefilters;
  const {
    topology,
    workflowScript,
    specialists,
    verificationGates,
    boulderExitCriteria,
    maxRepairRounds,
    costTier,
  } = selectWorkflowAndTopology(trimmed, mode, lane);

  const maker = (options.makerHarness ?? 'antigravity').trim() || 'antigravity';
  const candidate: SiRoutePlan = {
    schema_version: SI_ROUTE_SCHEMA_VERSION,
    ask: trimmed,
    mode,
    lane,
    pipeline,
    topology,
    workflow_script: workflowScript,
    skills,
    deterministic_prefilters: deterministicPrefilters,
    specialists,
    human_gates: humanGates,
    verification_gates: verificationGates,
    boulder_exit_criteria: boulderExitCriteria,
    max_repair_rounds: maxRepairRounds,
    maker_checker_rule: `maker (${maker}) cannot self-sign or self-merge; independent provider required for pr-gate pass.`,
    estimated_cost_tier: costTier,
  };

  return siRoutePlanSchema.parse(candidate);
}

export function formatSiRouteText(plan: SiRoutePlan): string {
  const lines = [
    `mode       : ${plan.mode}  (lane: ${plan.lane}, pipeline: ${plan.pipeline}, cost: ${plan.estimated_cost_tier})`,
    `topology   : ${plan.topology}`,
    `workflow   : ${plan.workflow_script ?? '(none — direct reasoner)'}`,
    `skills     : ${plan.skills.join(', ')}`,
    `prefilters : ${plan.deterministic_prefilters.join(' ; ')}`,
    `humanGates : ${plan.human_gates.length ? plan.human_gates.join(', ') : 'none'}`,
    `repairCap  : ${plan.max_repair_rounds}`,
    `specialists:`,
    ...plan.specialists.map(
      (s) => `  - ${s.id.padEnd(13)} model=${s.model.padEnd(6)} ws=${s.workspace.padEnd(7)} ro=${String(s.read_only).padEnd(5)} | ${s.role_brief}`,
    ),
    `verify     : ${plan.verification_gates.join(' ; ')}`,
    `boulderExit: ${plan.boulder_exit_criteria.join(' ; ')}`,
    `gateRule   : ${plan.maker_checker_rule}`,
  ];
  return lines.join('\n');
}
