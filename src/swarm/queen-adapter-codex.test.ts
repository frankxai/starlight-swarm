import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkQueenAdapter, parseQueenAdapter } from './queen-adapter';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const adapter = parseQueenAdapter(JSON.parse(read('../../adapters/codex/adapter.json')));

test('codex adapter conforms to the shared contract', () => {
  const failures = checkQueenAdapter(adapter, read('../../adapters/codex/ADAPTER.md'), read('../../queen/SOUL.md'));
  assert.deepEqual(failures, []);
});

test('codex adapter names its own harness and declares no second queen', () => {
  assert.equal(adapter.harness, 'codex');
  assert.equal(adapter.second_queen, false);
  assert.equal(adapter.seat, 'executor');
  assert.equal(adapter.strategy, 'markdown-block');
});
