import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkQueenAdapter, parseQueenAdapter } from './queen-adapter';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const adapter = parseQueenAdapter(JSON.parse(read('../../adapters/claude-code/adapter.json')));

test('claude-code adapter conforms to the shared contract', () => {
  const failures = checkQueenAdapter(adapter, read('../../adapters/claude-code/ADAPTER.md'), read('../../queen/SOUL.md'));
  assert.deepEqual(failures, []);
});

test('claude-code adapter names its own harness and declares no second queen', () => {
  assert.equal(adapter.harness, 'claude-code');
  assert.equal(adapter.second_queen, false);
  assert.equal(adapter.seat, 'executor');
  assert.equal(adapter.strategy, 'markdown-block');
});
