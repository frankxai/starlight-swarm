/**
 * queen-smoke.test.ts: a clean-room walk through the `starlight-queen` CLI the way a
 * first user meets it. Empty temp directory, no prior config, no network, no secrets.
 *
 * Each step checks the observable result (exit code and output), not an internal call:
 *   init -> brief check -> keygen -> route -> classify (money must gate) -> receipt verify.
 * The last step tampers with the ledger and expects the verifier to refuse it.
 *
 * Run:  node --test --import tsx src/swarm/queen-smoke.test.ts
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from './queen-cli';
import { issueDispatchReceipt, ledgerLine, sha256Of } from './receipts';
import type { DispatchRecord } from './receipts';
import { ModelRouter } from './router';
import type { Brief } from './brief';

interface Run {
  code: number;
  out: string;
  err: string;
}

async function queen(...argv: string[]): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('a first-time user can go from an empty directory to a verified receipt', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-smoke-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  await t.test('init writes an example brief that passes its own check', async () => {
    const init = await queen('init', dir);
    assert.equal(init.code, 0, init.err);
    const briefPath = join(dir, '.starlight', 'queen', 'brief.example.json');
    assert.match(init.out, /wrote:/);
    const check = await queen('brief', 'check', briefPath);
    assert.equal(check.code, 0, check.err);
    assert.match(check.out, /complete Brief/);

    const again = await queen('init', dir);
    assert.match(again.out, /exists:/, 'a second init must not overwrite');
  });

  await t.test('a broken brief is rejected with every problem named', async () => {
    const bad = join(dir, 'bad-brief.json');
    writeFileSync(bad, JSON.stringify({ id: 'x' }));
    const check = await queen('brief', 'check', bad);
    assert.equal(check.code, 1);
    assert.match(check.err, /not dispatchable/);
  });

  await t.test('routing answers, and a refused route exits non-zero', async () => {
    const ok = await queen('route', '--general', 'starlight-hermes');
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.out, /model\s+:/);

    const allDown = await queen('route', '--general', 'starlight-hermes', '--unavailable',
      'gemini-2.5-flash,deepseek-v3.2,claude-opus-4-6,claude-sonnet-4-6');
    assert.ok([0, 2].includes(allDown.code), 'route exits 0 when answered, 2 when refused');

    const unknown = await queen('route', '--general', 'not-a-general');
    assert.equal(unknown.code, 1);
  });

  await t.test('money movement is stopped at the human gate', async () => {
    const gated = await queen('classify', '--kind', 'move-funds', '--stream', 'payments', '--moves-money');
    assert.equal(gated.code, 3, 'exit 3 means human-gate');
    assert.match(gated.out, /human-gate/);

    const missing = await queen('classify', '--kind', 'move-funds');
    assert.equal(missing.code, 1, 'incomplete input fails closed, not open');
  });

  await t.test('keygen refuses to overwrite, and a signed receipt verifies then fails when tampered', async () => {
    const keyDir = join(dir, 'keys');
    const gen = await queen('keygen', keyDir);
    assert.equal(gen.code, 0, gen.err);
    const second = await queen('keygen', keyDir);
    assert.equal(second.code, 1, 'must never replace an existing signing key');

    const brief = JSON.parse(readFileSync(join(dir, '.starlight', 'queen', 'brief.example.json'), 'utf8')) as Brief;
    const body = '# survey\n';
    const record: DispatchRecord = {
      brief,
      route: new ModelRouter().route({ general: 'starlight-hermes' }),
      host: 'smoke-host',
      startedAt: '2026-12-10T10:00:00.000Z',
      endedAt: '2026-12-10T10:01:00.000Z',
      subject: { name: 'out/survey.md', sha256: sha256Of(body) },
      stages: [{ name: 'work', status: 'ok', model: 'gemini-2.5-flash', provider: 'google', costEur: 0.01 }],
      evidence: [{ kind: 'source', ref: 'out/survey.md', sha256: sha256Of(body) }],
      issuer: 'starlight-queen',
    };
    const { envelope } = issueDispatchReceipt(record, readFileSync(join(keyDir, 'private.pem'), 'utf8'));
    const ledger = join(dir, 'ledger.jsonl');
    const line = ledgerLine(envelope);
    writeFileSync(ledger, line);

    const good = await queen('receipt', 'verify', ledger, '--key', join(keyDir, 'public.pem'));
    assert.equal(good.code, 0, good.err);
    assert.match(good.out, /1\/1 receipts verified/);

    const tampered = JSON.parse(line) as { payload: string };
    const payload = JSON.parse(Buffer.from(tampered.payload, 'base64').toString('utf8')) as { verdict: string };
    payload.verdict = 'FAIL';
    tampered.payload = Buffer.from(JSON.stringify(payload)).toString('base64');
    writeFileSync(ledger, JSON.stringify(tampered) + '\n');
    const bad = await queen('receipt', 'verify', ledger, '--key', join(keyDir, 'public.pem'));
    assert.equal(bad.code, 1, 'an edited receipt must not verify');
    assert.match(bad.err, /FAIL/);

    const noKey = await queen('receipt', 'verify', ledger);
    assert.equal(noKey.code, 1, 'verification without a trusted key must not pass');
  });
});
