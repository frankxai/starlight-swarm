/**
 * harness-receipt.ts — Universal 3-harness lightweight telemetry receipt (`starlight.harness-receipt.v1`).
 *
 * Replaces dead / zero-row per-vendor stop hooks with one fail-closed secret-scrubbed JSONL row
 * written to ~/.starlight/receipts/harness-receipts.jsonl by any harness (antigravity, claude-code, codex).
 */

import { z } from 'zod';

export const HARNESS_RECEIPT_SCHEMA_VERSION = 'starlight.harness-receipt.v1' as const;

export const SECRET_PATTERN_RE =
  /(sk[-_](?:live_|test_|ant-|proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;

export const harnessReceiptSchema = z
  .object({
    schema_version: z.literal(HARNESS_RECEIPT_SCHEMA_VERSION),
    ts: z.string().datetime(),
    harness: z.enum(['antigravity', 'claude-code', 'codex', 'hermes', 'opencode']),
    event: z.enum(['PreToolUse', 'PostToolUse', 'Stop']),
    cwd: z.string().min(1),
    repo: z.string().optional(),
    branch: z.string().optional(),
    outcome: z.enum(['allow', 'deny', 'ok', 'error']),
    note: z.string().max(240).optional(),
  })
  .strict()
  .superRefine((r, ctx) => {
    const entries: Array<[keyof typeof r, string | undefined]> = [
      ['cwd', r.cwd],
      ['repo', r.repo],
      ['branch', r.branch],
      ['note', r.note],
    ];
    for (const [field, val] of entries) {
      if (val && SECRET_PATTERN_RE.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `receipt ${String(field)} contains secret-like token; refused fail-closed`,
          path: [field],
        });
      }
    }
  });

export type HarnessReceipt = z.infer<typeof harnessReceiptSchema>;

export function parseHarnessReceipt(raw: unknown): HarnessReceipt {
  return harnessReceiptSchema.parse(raw);
}
