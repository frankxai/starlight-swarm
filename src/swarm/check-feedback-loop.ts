/**
 * check-feedback-loop.ts — Convergence controller turning `starlight.check-feedback.v1`
 * PR review packets into bounded Scion-isolated swarm actions (`starlight.feedback-loop.v1`).
 */
import { z } from 'zod';

export const FEEDBACK_LOOP_SCHEMA_VERSION = 'starlight.feedback-loop.v1' as const;
const FEEDBACK_START = '<!-- starlight-check-feedback:v1 ';
const FEEDBACK_END = ' -->';

const FRANK_PATH_RE = /(^\.github\/workflows\/|^package\.json$|^package-lock\.json$|^pnpm-lock\.yaml$|(^|\/)(auth|oauth|billing|payments?|checkout|stripe|polar|dns|secrets?)(\/|\.|$))/i;

export function normalizeRepoPath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '');
}

export function isSafeRelativeRepoPath(p: string): boolean {
  const raw = p.trim();
  if (!raw || raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw) || raw.includes('\0')) return false;
  const normalized = normalizeRepoPath(raw);
  if (!normalized || normalized.startsWith('/')) return false;
  const segs = normalized.split('/');
  return !segs.some((s) => s === '..' || s === '.' || s === '');
}

export const swarmFeedbackFindingSchema = z
  .object({
    severity: z.string().min(1),
    path: z.string(),
    line: z.number().int().nullable(),
    title: z.string().min(1),
    source: z.string(),
  })
  .strict();

export const swarmFeedbackPacketSchema = z
  .object({
    schema_version: z.literal('starlight.check-feedback.v1'),
    repo: z.string().min(1),
    sha: z.string().min(7),
    review_id: z.string().min(1),
    author_harness: z.string().min(1),
    conclusion: z.enum(['pass', 'block', 'advisory', 'needs_human', 'error']),
    risk: z.enum(['low', 'medium', 'critical']),
    changed_lines: z.number().int().nonnegative(),
    rejected_unsupported: z.number().int().nonnegative(),
    blockers_count: z.number().int().nonnegative(),
    panel_models: z.array(z.string()),
    findings: z.array(swarmFeedbackFindingSchema),
    next_action: z.enum(['ready_to_merge', 'fix_findings', 'dispute_or_human', 'await_human_gate']),
  })
  .strict();
export type SwarmFeedbackPacket = z.infer<typeof swarmFeedbackPacketSchema>;

export const feedbackLoopInputSchema = z
  .object({
    feedback: swarmFeedbackPacketSchema.nullable(),
    expectedHeadSha: z.string().trim().min(7).nullable().optional().default(null),
    round: z.number().int().min(1),
    maxRounds: z.number().int().min(1).max(5).default(3),
    openReviewThreads: z.number().int().nonnegative().default(0),
    hasFrankPaths: z.boolean().default(false),
    circuitOpen: z.boolean().default(false),
  })
  .strict();
export type FeedbackLoopInput = z.infer<typeof feedbackLoopInputSchema>;

export const feedbackLoopActionSchema = z.discriminatedUnion('action', [
  z.object({
    schema_version: z.literal(FEEDBACK_LOOP_SCHEMA_VERSION),
    action: z.literal('ready_to_merge'),
    reason: z.string().min(1),
  }),
  z.object({
    schema_version: z.literal(FEEDBACK_LOOP_SCHEMA_VERSION),
    action: z.literal('dispatch_isolated_fix'),
    isolation: z.enum(['git-worktree', 'container-sandbox']),
    targetPaths: z.array(z.string()),
    openThreads: z.number().int().nonnegative(),
    nextRound: z.number().int().min(2),
    reason: z.string().min(1),
  }),
  z.object({
    schema_version: z.literal(FEEDBACK_LOOP_SCHEMA_VERSION),
    action: z.literal('escalate_third_vendor_dispute'),
    reason: z.string().min(1),
  }),
  z.object({
    schema_version: z.literal(FEEDBACK_LOOP_SCHEMA_VERSION),
    action: z.literal('await_check_result'),
    reason: z.string().min(1),
  }),
  z.object({
    schema_version: z.literal(FEEDBACK_LOOP_SCHEMA_VERSION),
    action: z.literal('await_human_gate'),
    reason: z.string().min(1),
  }),
  z.object({
    schema_version: z.literal(FEEDBACK_LOOP_SCHEMA_VERSION),
    action: z.literal('halt_circuit_open'),
    reason: z.string().min(1),
  }),
]);
export type FeedbackLoopDecision = z.infer<typeof feedbackLoopActionSchema>;

/** Parses the trailing starlight.check-feedback.v1 marker block fail-closed; prefer parseVerifiedCheckFeedbackComment for untrusted GitHub comments. */
export function parseCheckFeedbackComment(commentBody: string): SwarmFeedbackPacket | null {
  const start = commentBody.lastIndexOf(FEEDBACK_START);
  if (start < 0) return null;
  const payloadStart = start + FEEDBACK_START.length;
  const end = commentBody.indexOf(FEEDBACK_END, payloadStart);
  if (end < 0) return null;
  // Trailing anchor: refuse spoofed prose after the feedback block terminator
  if (commentBody.slice(end + FEEDBACK_END.length).trim().length > 0) return null;
  const payloadSlice = commentBody.slice(payloadStart, end);
  // Reject marker-splice injection inside the extracted payload before JSON parsing
  if (payloadSlice.includes('<!--') || payloadSlice.includes('-->')) return null;
  try {
    const raw: unknown = JSON.parse(payloadSlice);
    const res = swarmFeedbackPacketSchema.safeParse(raw);
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

export function parseVerifiedCheckFeedbackComment(
  comment: { body?: string | null; performed_via_github_app?: { id?: number | null } | null },
  expectedAppId: number,
  expectedSha: string,
  expectedRepo: string,
): SwarmFeedbackPacket | null {
  const cleanRepo = expectedRepo.trim().toLowerCase();
  const cleanSha = expectedSha.trim().toLowerCase();
  if (!Number.isInteger(expectedAppId) || expectedAppId <= 0 || !cleanRepo || !cleanSha) return null;
  if (comment.performed_via_github_app?.id !== expectedAppId) return null;
  const parsed = parseCheckFeedbackComment(comment.body ?? '');
  if (!parsed || parsed.sha.toLowerCase() !== cleanSha || parsed.repo.toLowerCase() !== cleanRepo) return null;
  return parsed;
}

export function computeFeedbackLoopStep(rawInput: FeedbackLoopInput): FeedbackLoopDecision {
  const input = feedbackLoopInputSchema.parse(rawInput);

  if (input.circuitOpen) {
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'halt_circuit_open',
      reason: 'Tool/provider circuit breaker is open; stop autonomous retries and inspect failure receipts.',
    };
  }

  const findingPaths = (input.feedback?.findings ?? []).map((f) => f.path).filter((p) => p.trim().length > 0);
  const frankTriggered = input.hasFrankPaths || findingPaths.some((p) => FRANK_PATH_RE.test(normalizeRepoPath(p)));
  if (frankTriggered) {
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'await_human_gate',
      reason: 'PR touches FRANK_PATHS (workflows, packages, auth, billing, DNS); Doctrine 0 requires Frank approval.',
    };
  }

  const unsafePath = findingPaths.find((p) => !isSafeRelativeRepoPath(p));
  if (unsafePath) {
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'await_human_gate',
      reason: `Unsafe finding path rejected fail-closed (${unsafePath}); human gate required.`,
    };
  }

  if (!input.feedback || !input.expectedHeadSha) {
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'await_check_result',
      reason: !input.feedback
        ? 'No starlight.check-feedback.v1 packet observed yet; wait for Starlight Review completion.'
        : 'Missing non-null expectedHeadSha; wait for exact head binding before acting on check feedback.',
    };
  }

  const fb = input.feedback;
  if (fb.sha.toLowerCase() !== input.expectedHeadSha.toLowerCase()) {
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'await_check_result',
      reason: `Feedback SHA (${fb.sha.slice(0, 7)}) does not match expected head SHA (${input.expectedHeadSha.slice(0, 7)}); wait for fresh review.`,
    };
  }

  if (fb.conclusion === 'pass') {
    if (fb.blockers_count > 0 || fb.findings.length > 0 || fb.next_action !== 'ready_to_merge') {
      return {
        schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
        action: 'await_human_gate',
        reason: 'Inconsistent pass packet carries blockers/findings or non-merge next_action; failing closed to human gate.',
      };
    }
    if (input.openReviewThreads > 0) {
      if (input.round >= input.maxRounds) {
        return {
          schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
          action: 'await_human_gate',
          reason: `Reached bounded convergence cap (round ${input.round}/${input.maxRounds}); escalating to human review.`,
        };
      }
      return {
        schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
        action: 'dispatch_isolated_fix',
        isolation: fb.risk === 'critical' ? 'container-sandbox' : 'git-worktree',
        targetPaths: [],
        openThreads: input.openReviewThreads,
        nextRound: input.round + 1,
        reason: `Dispatch bounded fix round ${input.round + 1}/${input.maxRounds} across 0 finding path(s) and ${input.openReviewThreads} thread(s).`,
      };
    }
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'ready_to_merge',
      reason: `Starlight Review passed at ${fb.sha.slice(0, 7)} with 0 open review threads.`,
    };
  }

  if (fb.conclusion === 'block') {
    if (fb.next_action === 'ready_to_merge' || (fb.next_action === 'fix_findings' && fb.blockers_count === 0 && fb.findings.length === 0)) {
      return {
        schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
        action: 'await_human_gate',
        reason: 'Inconsistent block packet (ready_to_merge or fix_findings with zero blockers/findings); failing closed to human gate.',
      };
    }
    if (input.round >= input.maxRounds) {
      return {
        schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
        action: 'await_human_gate',
        reason: `Reached bounded convergence cap (round ${input.round}/${input.maxRounds}); escalating to human review.`,
      };
    }
    if (fb.next_action === 'dispute_or_human') {
      return {
        schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
        action: 'escalate_third_vendor_dispute',
        reason: `Checker blocked at ${fb.sha.slice(0, 7)} without surviving quote-backed findings; route to independent /dispute model.`,
      };
    }
    if (fb.next_action === 'fix_findings') {
      const safePaths = [...new Set(findingPaths.map(normalizeRepoPath))];
      return {
        schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
        action: 'dispatch_isolated_fix',
        isolation: fb.risk === 'critical' ? 'container-sandbox' : 'git-worktree',
        targetPaths: safePaths,
        openThreads: input.openReviewThreads,
        nextRound: input.round + 1,
        reason: `Dispatch bounded fix round ${input.round + 1}/${input.maxRounds} across ${safePaths.length} finding path(s) and ${input.openReviewThreads} thread(s).`,
      };
    }
    return {
      schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
      action: 'await_human_gate',
      reason: `Conclusion=${fb.conclusion} (${fb.next_action}); human sign-off required before merge.`,
    };
  }

  return {
    schema_version: FEEDBACK_LOOP_SCHEMA_VERSION,
    action: 'await_human_gate',
    reason: `Conclusion=${fb.conclusion} (${fb.next_action}); human sign-off required before merge.`,
  };
}
