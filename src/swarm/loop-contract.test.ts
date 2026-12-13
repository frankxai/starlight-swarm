import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { main } from './queen-cli';
import { validateAllLoops, validateLoopDirectory, validateLoopManifest } from './loop-contract';

const VALID_SAMPLE = {
  schemaVersion: 1,
  name: 'Sample Loop',
  slug: 'sample-loop',
  goal: 'Ensure sample invariant remains verified and clean.',
  owner: 'antigravity-scout',
  independentVerifier: 'codex-checker',
  cadence: 'hourly',
  verdict: 'GO' as const,
  maxIterations: 2,
  stopAfterSameFailure: 2,
  budget: { maxMinutes: 10, maxCostUsd: 0.5 },
  verificationCommands: ['npm test'],
  forbiddenScope: ['credentials', 'billing', 'force pushes'],
};

test('all 5 canonical loops under loops/ pass strict validation', () => {
  const loopsRoot = fileURLToPath(new URL('../../loops', import.meta.url));
  const results = validateAllLoops(loopsRoot);
  assert.equal(results.length, 5);
  for (const r of results) {
    assert.equal(r.ok, true, `${r.slug} failed: ${r.problems.join(', ')}`);
  }
});

test('unbounded maxIterations > 5 is rejected fail-closed', () => {
  assert.throws(() => validateLoopManifest({ ...VALID_SAMPLE, maxIterations: 99 }));
});

test('self-verifying loop where independentVerifier === owner is rejected', () => {
  assert.throws(
    () => validateLoopManifest({ ...VALID_SAMPLE, independentVerifier: VALID_SAMPLE.owner }),
    /independentVerifier must differ from owner/,
  );
});

test('loop missing billing or credentials in forbiddenScope is rejected', () => {
  assert.throws(
    () => validateLoopManifest({ ...VALID_SAMPLE, forbiddenScope: ['credentials', 'force pushes', 'dns'] }),
    /forbiddenScope must include.*billing/,
  );
});

test('validateLoopDirectory rejects missing LOOP.md Exit evidence section', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-check-'));
  try {
    const sub = join(dir, 'sample-loop');
    mkdirSync(sub);
    writeFileSync(join(sub, 'manifest.json'), JSON.stringify(VALID_SAMPLE));
    writeFileSync(join(sub, 'LOOP.md'), '# Sample\nNo exit section.\n');
    const res = validateLoopDirectory(sub, 'sample-loop');
    assert.equal(res.ok, false);
    assert.ok(res.problems.some((p) => /Exit evidence/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('starlight-queen loops check --json passes on canonical loops', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(['loops', 'check', '--json'], { out: (s) => out.push(s), err: (s) => err.push(s) });
  assert.equal(code, 0, err.join('\n'));
  const parsed = JSON.parse(out.join('\n')) as { total: number; invalid: number };
  assert.equal(parsed.total, 5);
  assert.equal(parsed.invalid, 0);
});
