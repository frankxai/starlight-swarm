import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HARNESS_RECEIPT_SCHEMA_VERSION, parseHarnessReceipt } from './harness-receipt';

test('valid harness receipt parses across Antigravity, Claude Code, and Codex', () => {
  for (const harness of ['antigravity', 'claude-code', 'codex'] as const) {
    const r = parseHarnessReceipt({
      schema_version: HARNESS_RECEIPT_SCHEMA_VERSION,
      ts: '2026-12-13T20:00:00.000Z',
      harness,
      event: 'Stop',
      cwd: 'C:/Users/frank/starlight/repos/starlight-swarm',
      repo: 'frankxai/starlight-swarm',
      branch: 'agent/antigravity/si-v2-router',
      outcome: 'ok',
      note: 'turn completed cleanly',
    });
    assert.equal(r.harness, harness);
  }
});

test('secret-like token inside receipt note or path is rejected fail-closed', () => {
  assert.throws(
    () =>
      parseHarnessReceipt({
        schema_version: HARNESS_RECEIPT_SCHEMA_VERSION,
        ts: '2026-12-13T20:00:00.000Z',
        harness: 'antigravity',
        event: 'Stop',
        cwd: 'C:/Users/frank/starlight',
        outcome: 'ok',
        note: 'token sk-ant-secret1234567890abcdef',
      }),
    /secret-like token/,
  );
});
