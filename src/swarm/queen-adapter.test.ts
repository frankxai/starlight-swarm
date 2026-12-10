import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { checkQueenAdapter, parseQueenAdapter } from './queen-adapter';

const soul = readFileSync(new URL('../../queen/SOUL.md', import.meta.url), 'utf8');

const valid = {
  schema_version: 'starlight.queen-adapter.v1',
  harness: 'codex',
  soul: 'queen/SOUL.md',
  instruction_target: '~/.codex/AGENTS.md',
  strategy: 'markdown-block',
  seat: 'executor',
  second_queen: false,
  capabilities: ['implementation'],
  limitations: ['example'],
};
const goodDoc = 'Reads queen/SOUL.md. Target ~/.codex/AGENTS.md.\n\n## Limitations\n\n- example\n';

test('the shipped SOUL has the sections every adapter relies on', () => {
  assert.deepEqual(checkQueenAdapter(parseQueenAdapter(valid), goodDoc, soul), []);
});

test('an adapter that declares a second queen is rejected', () => {
  assert.throws(() => parseQueenAdapter({ ...valid, second_queen: true }));
});

test('an unknown harness is rejected', () => {
  assert.throws(() => parseQueenAdapter({ ...valid, harness: 'other' }));
});

test('a doc that does not point at the SOUL fails', () => {
  const failures = checkQueenAdapter(parseQueenAdapter(valid), '## Limitations\n~/.codex/AGENTS.md', soul);
  assert.ok(failures.some((f) => /does not point at/.test(f)));
});

test('a doc that restates the identity fails', () => {
  const doc = goodDoc + '\n## Who she is\n';
  const failures = checkQueenAdapter(parseQueenAdapter(valid), doc, soul);
  assert.ok(failures.some((f) => /restates the Queen identity/.test(f)));
});

test('a doc with no limitations section fails', () => {
  const failures = checkQueenAdapter(parseQueenAdapter(valid), 'queen/SOUL.md ~/.codex/AGENTS.md', soul);
  assert.ok(failures.some((f) => /Limitations/.test(f)));
});

test('OpenCode cannot be parsed as an executor seat', () => {
  assert.throws(
    () => parseQueenAdapter({ ...valid, harness: 'opencode', instruction_target: '~/.config/opencode/AGENTS.md', seat: 'executor' }),
    /OpenCode must stay disabled/,
  );
});

test('OpenCode parses and conforms when its seat is disabled', () => {
  const opencode = parseQueenAdapter({ ...valid, harness: 'opencode', instruction_target: '~/.config/opencode/AGENTS.md', seat: 'disabled' });
  const doc = 'queen/SOUL.md ~/.config/opencode/AGENTS.md\n## Limitations\n';
  assert.deepEqual(checkQueenAdapter(opencode, doc, soul), []);
});

test('a SOUL that lost a required heading fails every adapter', () => {
  const broken = soul.replace('## Human gates', '## Gates');
  assert.ok(checkQueenAdapter(parseQueenAdapter(valid), goodDoc, broken).some((f) => /Human gates/.test(f)));
});
