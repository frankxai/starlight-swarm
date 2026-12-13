import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HARNESS_RECEIPT_SCHEMA_VERSION, parseHarnessReceipt } from './harness-receipt';

const BASE = {
  schema_version: HARNESS_RECEIPT_SCHEMA_VERSION,
  ts: '2026-12-13T20:00:00.000Z',
  harness: 'antigravity' as const,
  event: 'Stop' as const,
  cwd: 'C:/Users/frank/starlight/repos/starlight-swarm',
  repo: 'frankxai/starlight-swarm',
  branch: 'agent/antigravity/si-v2-router',
  outcome: 'ok' as const,
};

test('valid harness receipt parses across Antigravity, Claude Code, and Codex', () => {
  for (const harness of ['antigravity', 'claude-code', 'codex'] as const) {
    const r = parseHarnessReceipt({ ...BASE, harness, note: 'turn completed cleanly' });
    assert.equal(r.harness, harness);
  }
});

test('secret-like tokens (Stripe, GitHub PAT, Google key, Slack, JWT) are rejected with exact field path', () => {
  const samples: Array<{ field: 'note' | 'branch' | 'cwd'; value: string }> = [
    { field: 'note', value: ['sk', 'live', '51AbCdEfGhIjKlMnOpQrStUv'].join('_') },
    { field: 'note', value: ['github', 'pat', '11ABCDEFG0123456789', 'abcdef'].join('_') },
    { field: 'note', value: 'AIza' + 'SyDummyKeyValue1234567890abcdefghijk' },
    {
      field: 'branch',
      value: 'fix/' + ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3OCJ9', 'sig1234567890'].join('.'),
    },
    { field: 'cwd', value: 'C:/tmp/' + ['xoxb', '1234567890', 'abcdef'].join('-') },
  ];

  for (const s of samples) {
    assert.throws(
      () => parseHarnessReceipt({ ...BASE, [s.field]: s.value }),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        return msg.includes('secret-like token') && msg.includes(`"${s.field}"`);
      },
    );
  }
});
