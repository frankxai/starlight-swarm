import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkQueenAdapter, parseQueenAdapter } from './queen-adapter';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const adapter = parseQueenAdapter(JSON.parse(read('../../adapters/hermes/adapter.json')));

test('hermes adapter conforms to the shared contract', () => {
  const failures = checkQueenAdapter(adapter, read('../../adapters/hermes/ADAPTER.md'), read('../../queen/SOUL.md'));
  assert.deepEqual(failures, []);
});

test('hermes adapter names its own harness and declares no second queen', () => {
  assert.equal(adapter.harness, 'hermes');
  assert.equal(adapter.second_queen, false);
  assert.equal(adapter.seat, 'executor');
  assert.equal(adapter.strategy, 'profile-header');
});
