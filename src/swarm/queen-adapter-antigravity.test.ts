import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkQueenAdapter, parseQueenAdapter } from './queen-adapter';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const adapter = parseQueenAdapter(JSON.parse(read('../../adapters/antigravity/adapter.json')));

test('antigravity adapter conforms to the shared contract', () => {
  const failures = checkQueenAdapter(adapter, read('../../adapters/antigravity/ADAPTER.md'), read('../../queen/SOUL.md'));
  assert.deepEqual(failures, []);
});

test('antigravity adapter names its own harness and declares no second queen', () => {
  assert.equal(adapter.harness, 'antigravity');
  assert.equal(adapter.second_queen, false);
  assert.equal(adapter.seat, 'executor');
  assert.equal(adapter.strategy, 'markdown-block');
  assert.equal(adapter.instruction_target, '~/.gemini/config/AGENTS.md');
});
