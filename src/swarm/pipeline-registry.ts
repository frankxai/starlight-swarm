/**
 * pipeline-registry.ts — Canonical 6-Pipeline Operating Specification for `/si` v2.2.
 *
 * Unifies Starlight's core build lanes (software-dev, ai-dev, memory, skills-workflows,
 * web-design, content) with license-clean engineering patterns from the top OSS ecosystem:
 *   - EvolvingLMMs-Lab/the-harness: 0-token deterministic pre-filters before LLM spend
 *   - ruvnet/ruflo (MIT): bounded loop guardrails & realpath containment
 *   - garrytan/gbrain (MIT): page-level RRF & fail-closed memory write gates
 *   - garrytan/gstack (MIT): role-ref browser QA & judgment-filtered multi-review
 *   - promptfoo / opencode (MIT): golden eval rubrics & plan/build separation
 *   - code-yeongyu/oh-my-openagent (SUL-1.0, ideas only): boulder completion criteria
 */

import { z } from 'zod';

export const PIPELINE_SCHEMA_VERSION = 'starlight.pipeline.v1' as const;

export const siPipelineIdSchema = z.enum([
  'software-dev',
  'ai-dev',
  'memory',
  'skills-workflows',
  'web-design',
  'content',
  'general',
]);
export type SiPipelineId = z.infer<typeof siPipelineIdSchema>;

export const canonicalPipelineIdSchema = z.enum([
  'software-dev',
  'ai-dev',
  'memory',
  'skills-workflows',
  'web-design',
  'content',
]);
export type CanonicalPipelineId = z.infer<typeof canonicalPipelineIdSchema>;

export const pipelineSpecSchema = z
  .object({
    schema_version: z.literal(PIPELINE_SCHEMA_VERSION),
    id: canonicalPipelineIdSchema,
    name: z.string().min(1),
    owningRepo: z.string().min(1),
    purpose: z.string().min(1),
    stages: z.array(z.string().min(1)).min(3),
    deterministicPrefilters: z.array(z.string().min(1)).min(2),
    canonicalSkills: z.array(z.string().min(1)).min(1).max(3),
    workflowScript: z
      .enum([
        'workflows/antigravity/si_ship.py',
        'workflows/antigravity/si_pr_drain.py',
        'workflows/antigravity/si_brief.py',
        'workflows/antigravity/si_pipeline_audit.py',
        'workflows/antigravity/si_skill_eval.py',
        'workflows/antigravity/si_brand_roadmap.py',
      ])
      .nullable(),
    primaryEvalCommand: z.string().min(1),
    makerCheckerGate: z.string().min(1),
    upstreamPatterns: z.array(z.string().min(1)).min(1),
  })
  .strict();

export type PipelineSpec = z.infer<typeof pipelineSpecSchema>;

export const STARLIGHT_PIPELINES: Record<CanonicalPipelineId, PipelineSpec> = {
  'software-dev': {
    schema_version: PIPELINE_SCHEMA_VERSION,
    id: 'software-dev',
    name: 'Software Development & Agentic Engineering Pipeline',
    owningRepo: 'frankxai/starlight-swarm',
    purpose:
      'Deliver tested TypeScript/Python/Cloudflare Workers changes in isolated worktrees with zero FRANK_PATHS bypasses and independent PR verification.',
    stages: [
      '1. Ground in TRUTH.md + verify clean worktree via verify-lane.mjs',
      '2. Spec & failing regression test first (plan before build)',
      '3. Isolated branch implementation + 0-token typecheck/gitleaks prefilter',
      '4. Serialized maker != checker exact-SHA audit + pr-gate.mjs signoff',
      '5. Green CI verification + pr-gate.mjs merge (non-FRANK_PATHS only)',
    ],
    deterministicPrefilters: [
      'verify-lane.mjs repo/origin/branch check',
      'npx tsc --noEmit + unit test execution before PR ready',
      'gitleaks secret scan (0 leaks) + FRANK_PATHS diff check',
    ],
    canonicalSkills: ['gstack-plan-eng-review', 'verification-loop', 'starlight-pr-review-ship'],
    workflowScript: 'workflows/antigravity/si_ship.py',
    primaryEvalCommand: 'npx tsc --noEmit && node --test --import tsx src/swarm/*.test.ts',
    makerCheckerGate: 'pr-gate.mjs signoff by a different provider harness at exact headRefOid',
    upstreamPatterns: [
      'anomaly/opencode (MIT): plan/build separation & LSP diagnostics',
      'github/gh-aw: repo-event-driven CI agent pipelines with scoped tokens',
      'ruvnet/ruflo (MIT R1/R2): realpath containment & tool-loop circuit breaker',
    ],
  },

  'ai-dev': {
    schema_version: PIPELINE_SCHEMA_VERSION,
    id: 'ai-dev',
    name: 'AI Engineering, Evals & Harness Runtime Pipeline',
    owningRepo: 'frankxai/starlight-swarm',
    purpose:
      'Build deterministic routers, MCP servers, model routing policies, and prompt/agent harnesses gated by golden eval datasets and circuit breakers.',
    stages: [
      '1. Define strict Zod I/O schemas and golden failure cases first',
      '2. Enforce 0-token deterministic routing/guardrails before model inference',
      '3. Add bounded tool circuit-breaker and cost/timeout budgets',
      '4. Run golden eval regression suite (>=95% pass) + provider conformance checks',
      '5. Emit harness receipt + independent cross-provider audit',
    ],
    deterministicPrefilters: [
      'Zod strict schema validation on router/MCP inputs & outputs',
      'Tool-circuit-breaker state check (open >=5 consecutive identical errors)',
      'Golden dataset offline assertion before live API evals',
    ],
    canonicalSkills: ['mcp-2025-patterns', 'verification-loop', 'gstack-cso'],
    workflowScript: 'workflows/antigravity/si_pipeline_audit.py',
    primaryEvalCommand:
      'node --test --import tsx src/swarm/si-router.eval.test.ts src/swarm/tool-circuit-breaker.test.ts',
    makerCheckerGate: 'Cross-provider eval review + schema drift check before merge',
    upstreamPatterns: [
      'EvolvingLMMs-Lab/the-harness (idea only): 0-token deterministic pre-filters before LLM calls',
      'promptfoo/promptfoo (MIT): CI-gated golden dataset & red-team rubrics',
      'code-yeongyu/oh-my-openagent (SUL-1.0 ideas only): bounded boulder exit criteria',
    ],
  },

  memory: {
    schema_version: PIPELINE_SCHEMA_VERSION,
    id: 'memory',
    name: 'Sovereign Hybrid Memory & Bi-Temporal Knowledge Pipeline',
    owningRepo: 'frankxai/starlight-memory',
    purpose:
      'Maintain L1 append-only JSONL truth protected by a fail-closed injection/secret gate, page-level RRF hybrid retrieval, and dreaming consolidation.',
    stages: [
      '1. Enforce fail-closed assessMemory() write gate (PII, secrets, obfuscated injections)',
      '2. Write L1 append-only JSONL truth with tenant + privacy_class + provenance',
      '3. Rebuild disposable L2 lexical + vector indices with page-level RRF fusion',
      '4. Query with bi-temporal validity windows + 90-day half-life decay',
      '5. Consolidate patterns into Wisdom/Operational vaults without creating a second writer',
    ],
    deterministicPrefilters: [
      'assertContainedPath() realpath jail against traversal & symlink escape',
      'assessMemory() fail-closed write gate + bounded decode rescan',
      'Privacy tag filter dropping secret/regulated records from external projections',
    ],
    canonicalSkills: ['memory-vault-management', 'starlight-memory', 'notion-operating-system'],
    workflowScript: null,
    primaryEvalCommand: 'npm test',
    makerCheckerGate: 'Independent security/recall review on write-gate & retrieval diffs',
    upstreamPatterns: [
      'garrytan/gbrain (MIT G1/G4): page-level RRF fusion & fail-closed write gate',
      'getzep/graphiti (idea): bi-temporal edge validity windows',
      'letta-ai/letta & cognee (ideas): tiered core-block paging & local KG extraction',
    ],
  },

  'skills-workflows': {
    schema_version: PIPELINE_SCHEMA_VERSION,
    id: 'skills-workflows',
    name: 'Skills, Bounded Loops & Cross-Harness Workflow Pipeline',
    owningRepo: 'frankxai/claude-code-config',
    purpose:
      'Author, lint, evaluate, deduplicate, and project progressive <=3 skill packs, universal 3-hook runners, and 5 canonical bounded loops across harnesses.',
    stages: [
      '1. Audit skill surfaces for byte parity, zero $<digit>, and duplicate bloat',
      '2. Author/trim progressive SKILL.md (<200 lines target, concrete CLI steps)',
      '3. Register trigger rule or bounded loop manifest with concrete verificationCommands',
      '4. Run static + Cloud si_skill_eval.py quality sweep',
      '5. Project unified skills cleanly across Antigravity, Claude Code, and Codex',
    ],
    deterministicPrefilters: [
      'Regex scan confirming zero $<digit> positional tokens in SKILL.md',
      'Byte/SHA-256 parity check for canonical cross-harness skills (e.g. si/SKILL.md)',
      'starlight-queen loops check verifying all bounded loop manifests',
    ],
    canonicalSkills: ['run-workflow', 'workflow-skill-creator', 'verification-loop'],
    workflowScript: 'workflows/antigravity/si_skill_eval.py',
    primaryEvalCommand: 'node bin/starlight-queen.mjs loops check',
    makerCheckerGate: 'Cross-harness skill lint + headless reviewer signoff',
    upstreamPatterns: [
      'garrytan/gstack (MIT): role-scoped skills & PreToolUse freeze/careful guards',
      'EvolvingLMMs-Lab/the-harness (idea only): progressive on-demand skill loading (<=3 cap)',
      'ruvnet/ruflo (MIT): canonical hook triage without second orchestrator daemons',
    ],
  },

  'web-design': {
    schema_version: PIPELINE_SCHEMA_VERSION,
    id: 'web-design',
    name: 'Flagship Web Design, Motion & Brand System Pipeline',
    owningRepo: 'frankxai/starlight-design-intelligence',
    purpose:
      'Produce flagship multi-brand Next.js/WebGL surfaces grounded in TRUTH.md, brand tokens, mobile-first layout structure, anti-slop critique, and visual QA.',
    stages: [
      '1. Lock brand pack, TRUTH.md offer/waitlist rules, and single-brand visual direction',
      '2. Author mobile-first (375/768/1440px) static hierarchy + real contrast tokens',
      '3. Apply purposeful motion with prefers-reduced-motion fallback & clean WebGL disposal',
      '4. Capture rendered DOM/viewport evidence via headless browser + visual-qa',
      '5. Pass design, accessibility, and editorial anti-slop gates prior to preview share',
    ],
    deterministicPrefilters: [
      'Brand ownership & waitlist-first check against TRUTH.md',
      'Prefers-reduced-motion + WebGL/lifecycle unmount verification',
      'Forbidden cliché / synthetic claim string scan before deploy',
    ],
    canonicalSkills: ['refero-design', 'impeccable', 'emil-design-eng'],
    workflowScript: 'workflows/antigravity/si_ship.py',
    primaryEvalCommand: 'npm test',
    makerCheckerGate: 'Different-provider visual/UX critique + desktop/mobile screenshot verification',
    upstreamPatterns: [
      'pbakaus/impeccable (Apache-2.0): anti-slop craft & critique taxonomy',
      'garrytan/gstack (MIT S1): accessibility-tree @eN locator verification',
      'emil-design-eng: interruption-safe motion & native feel discipline',
    ],
  },

  content: {
    schema_version: PIPELINE_SCHEMA_VERSION,
    id: 'content',
    name: 'Editorial, Video, Music & Multi-Brand Distribution Pipeline',
    owningRepo: 'frankxai/publishing-house',
    purpose:
      'Create research-backed articles, books, HyperFrames trailers, and social assets anchored in CREATOR.md/METRICS_TRUTH.md with strict human external-send gates.',
    stages: [
      '1. Ground in CREATOR.md, METRICS_TRUTH.md, and verified source corpus',
      '2. Produce structured outline / storyboard before full generation',
      '3. Run humanizer + citation/metric truth filter (zero invented stats)',
      '4. Render deterministic web/EPUB/HyperFrames assets locally or in preview',
      '5. Stage publish-ready package in approval queue; halt fail-closed at external send',
    ],
    deterministicPrefilters: [
      'METRICS_TRUTH.md number provenance + verified-date check',
      'Private-repo link check blocking internal github.com/frankxai/... URLs on public pages',
      'Doctrine 0 external-send gate holding live email/social publish for human approval',
    ],
    canonicalSkills: ['hyperframes', 'hyperframes-animation', 'media-use'],
    workflowScript: 'workflows/antigravity/si_brand_roadmap.py',
    primaryEvalCommand: 'node --test --import tsx src/swarm/pipeline-registry.test.ts',
    makerCheckerGate: 'Editorial anti-slop + METRICS_TRUTH check + Doctrine 0 send gate',
    upstreamPatterns: [
      'HyperFrames (Apache/internal): single paused timeline deterministic HTML->video renders',
      'Starlight Editorial Gate: anti-prestige prose & verified claims contract',
    ],
  },
};

// Parse all 6 canonical specs at module initialization so invalid definitions fail fast.
for (const spec of Object.values(STARLIGHT_PIPELINES)) {
  pipelineSpecSchema.parse(spec);
}

export function listPipelines(): PipelineSpec[] {
  return Object.values(STARLIGHT_PIPELINES);
}

export function getPipeline(id: CanonicalPipelineId): PipelineSpec {
  return STARLIGHT_PIPELINES[id];
}

/**
 * Deterministic <1ms classifier mapping a plain-language ask to one of the 6 pipelines
 * (or 'general' when the ask spans generic status/strategy with no pipeline specialization).
 */
export function classifyPipeline(ask: string): SiPipelineId {
  const s = ask.trim();
  if (!s) return 'general';

  // Software engineering explicit bug/fix/PR/CI intents win over media nouns (e.g. "fix bug in the video player")
  if (
    /\b(prs?|pull requests?|drain|triage|fix(?:ing)?\s+(?:the\s+|a\s+)?(?:bug|error|ci|test|crash)|bugs?\s+in|refactor|migrate|worktrees?)\b/i.test(
      s,
    ) &&
    !/\b(ui|ux|webdesign|web design|typography|landing page)\b/i.test(s)
  ) {
    return 'software-dev';
  }

  // Content video/article/editorial takes precedence when explicit media formats appear
  if (
    /\b(hyperframes?|video|trailer|reel|article|blog|newsletter|book|epub|editorial|copywriting|humanizer|social post|metrics_truth|creator\.md|brand roadmap|featuremap)\b/i.test(
      s,
    )
  ) {
    return 'content';
  }

  // Skills, workflows, loops, pruning, and cross-harness sync
  if (
    /\b(skill\.md|skills?|skill-rules|workflows?|bounded loops?|loops?\/|prun(?:e|ing)|census|cross-harness|lint-skills)\b/i.test(
      s,
    )
  ) {
    return 'skills-workflows';
  }

  // Web design, UI/UX, typography, anti-slop, shaders
  if (
    /\b(webdesign|web design|ui|ux|landing page|typography|tailwind|visual[- ]qa|anti[- ]?slop|hero|brand pack|redesign|webgl|shader|studio ui|a11y|design system|footer component|docs footer)\b/i.test(
      s,
    )
  ) {
    return 'web-design';
  }

  // Memory vaults, hybrid index, RRF, bi-temporal, Notion second brain
  if (
    /\b(memory|vaults?|mempalace|hybrid[- ]index|page[- ]level rrf|rrf|bi[- ]?temporal|write[- ]?gate|notion|second brain|dreaming|consolidat(?:e|ion))\b/i.test(
      s,
    )
  ) {
    return 'memory';
  }

  // AI development: evals, promptfoo, circuit breaker, MCP, model routing, harness architecture
  if (
    /\b(evals?|promptfoo|golden dataset|circuit[- ]?breaker|mcp(?:\s+server)?|model[- ]?rout(?:e|ing)|harness|guardrails?|agent sdk|benchmark)\b/i.test(
      s,
    )
  ) {
    return 'ai-dev';
  }

  // Software engineering: TypeScript, Cloudflare Workers, CLI, tests, repos, packages
  if (
    /\b(typescript|bugs?|fix|cloudflare|workers?|endpoints?|apis?|cli|tests?|repos?|packages?|starlight-kernel|gitleaks|checkout)\b/i.test(
      s,
    )
  ) {
    return 'software-dev';
  }

  return 'general';
}
