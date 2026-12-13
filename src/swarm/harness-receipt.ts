/**
 * harness-receipt.ts — Universal 3-harness lightweight telemetry receipt (`starlight.harness-receipt.v1`).
 *
 * Replaces dead / zero-row per-vendor stop hooks with one fail-closed secret-scrubbed JSONL row
 * written to ~/.starlight/receipts/harness-receipts.jsonl by any harness (antigravity, claude-code, codex).
 */

import { z } from 'zod';

export const HARNESS_RECEIPT_SCHEMA_VERSION = 'starlight.harness-receipt.v1' as const;

const SECRET_PATTERN_RE =
  /(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{16,})/;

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
    const fields = [r.cwd, r.repo ?? '', r.branch ?? '', r.note ?? ''];
    for (const val of fields) {
      if (SECRET_PATTERN_RE.test(val)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'receipt field contains secret-like token; refused fail-closed',
          path: ['note'],
        });
      }
    }
  });

export type HarnessReceipt = z.infer<typeof harnessReceiptSchema>;

export function parseHarnessReceipt(raw: unknown): HarnessReceipt {
  return harnessReceiptSchema.parse(raw);
}
