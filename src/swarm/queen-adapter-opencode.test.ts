import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkQueenAdapter, parseQueenAdapter } from './queen-adapter';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const adapter = parseQueenAdapter(JSON.parse(read('../../adapters/opencode/adapter.json')));

test('opencode adapter conforms to the shared contract', () => {
  const failures = checkQueenAdapter(adapter, read('../../adapters/opencode/ADAPTER.md'), read('../../queen/SOUL.md'));
  assert.deepEqual(failures, []);
});

test('opencode adapter names its own harness and declares no second queen', () => {
  assert.equal(adapter.harness, 'opencode');
  assert.equal(adapter.second_queen, false);
  assert.equal(adapter.seat, 'disabled');
  assert.equal(adapter.strategy, 'markdown-block');
});
