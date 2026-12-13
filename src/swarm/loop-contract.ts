/**
 * loop-contract.ts — Strict validator for canonical `.loop` contracts.
 *
 * Replaces 34 dormant scattered loop contracts with 5 tightly-bounded loops:
 *   - maxIterations bounded 1..5 (never infinite)
 *   - stopAfterSameFailure bounded 1..2
 *   - independentVerifier !== owner (maker != checker)
 *   - forbiddenScope must include credentials, billing, force pushes
 *   - explicit budget ceiling (maxMinutes, maxCostUsd)
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const REQUIRED_FORBIDDEN = ['credentials', 'billing', 'force pushes'] as const;

export const loopManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    name: z.string().min(1),
    slug: z.string().regex(/^[a-z0-9-]+$/, 'slug must be kebab-case'),
    goal: z.string().min(10),
    owner: z.string().min(1),
    independentVerifier: z.string().min(1),
    cadence: z.string().min(1),
    verdict: z.enum(['GO', 'HOLD', 'RETIRED']),
    maxIterations: z.number().int().min(1).max(5),
    stopAfterSameFailure: z.number().int().min(1).max(2),
    budget: z
      .object({
        maxMinutes: z.number().int().min(1).max(60),
        maxCostUsd: z.number().min(0).max(10),
      })
      .strict(),
    verificationCommands: z.array(z.string().min(1)).min(1),
    forbiddenScope: z.array(z.string().min(1)).min(3),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.independentVerifier.trim().toLowerCase() === m.owner.trim().toLowerCase()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'independentVerifier must differ from owner (maker != checker)',
        path: ['independentVerifier'],
      });
    }
    const lowerForbidden = new Set(m.forbiddenScope.map((s) => s.toLowerCase()));
    for (const req of REQUIRED_FORBIDDEN) {
      if (!lowerForbidden.has(req)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `forbiddenScope must include "${req}"`,
          path: ['forbiddenScope'],
        });
      }
    }
  });

export type LoopManifest = z.infer<typeof loopManifestSchema>;

export function validateLoopManifest(raw: unknown): LoopManifest {
  return loopManifestSchema.parse(raw);
}

export interface LoopCheckEntry {
  slug: string;
  ok: boolean;
  manifest?: LoopManifest;
  problems: string[];
}

export function validateLoopDirectory(loopDir: string, expectedSlug?: string): LoopCheckEntry {
  const manifestPath = join(loopDir, 'manifest.json');
  const loopDocPath = join(loopDir, 'LOOP.md');
  const slug = expectedSlug ?? loopDir.split(/[/\\]/).pop() ?? 'unknown';
  const problems: string[] = [];

  if (!existsSync(manifestPath)) problems.push('missing manifest.json');
  if (!existsSync(loopDocPath)) problems.push('missing LOOP.md');
  if (problems.length > 0) return { slug, ok: false, problems };

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return { slug, ok: false, problems: [`invalid JSON: ${(err as Error).message}`] };
  }

  const res = loopManifestSchema.safeParse(parsedRaw);
  if (!res.success) {
    for (const issue of res.error.issues) {
      problems.push(`${issue.path.join('.') || 'root'}: ${issue.message}`);
    }
    return { slug, ok: false, problems };
  }

  if (res.data.slug !== slug) {
    problems.push(`manifest slug "${res.data.slug}" does not match folder "${slug}"`);
    return { slug, ok: false, problems };
  }

  const doc = readFileSync(loopDocPath, 'utf8');
  if (!doc.includes('## Exit evidence')) {
    problems.push('LOOP.md missing "## Exit evidence" section');
    return { slug, ok: false, problems };
  }

  return { slug, ok: true, manifest: res.data, problems: [] };
}

export function validateAllLoops(loopsRoot: string): LoopCheckEntry[] {
  if (!existsSync(loopsRoot)) return [];
  const entries = readdirSync(loopsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  return entries.map((d) => validateLoopDirectory(join(loopsRoot, d.name), d.name));
}
