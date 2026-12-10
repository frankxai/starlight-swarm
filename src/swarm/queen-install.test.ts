import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { main } from './queen-cli';
import { parseQueenAdapter } from './queen-adapter';
import { InstallError, applyBlock, findBlock, planInstall, removeBlock, renderBlock } from './queen-install';

const adapter = (over: Record<string, unknown> = {}) =>
  parseQueenAdapter({
    schema_version: 'starlight.queen-adapter.v1',
    harness: 'codex',
    soul: 'queen/SOUL.md',
    instruction_target: '~/.codex/AGENTS.md',
    strategy: 'markdown-block',
    seat: 'executor',
    second_queen: false,
    capabilities: ['x'],
    limitations: ['y'],
    ...over,
  });

const SOUL = '/work/queen/SOUL.md';
const ORIGINAL = '# My rules\n\nKeep tests green.\n';

test('the block is a pointer to the SOUL, not a copy of it', () => {
  const block = renderBlock(adapter(), SOUL);
  assert.ok(block.includes(SOUL));
  assert.ok(!/Who she is|Human gates/.test(block), 'no SOUL text is copied into the block');
});

test('install appends after existing content and leaves that content byte for byte', () => {
  const plan = planInstall(ORIGINAL, adapter(), SOUL);
  assert.equal(plan.action, 'append');
  assert.ok(plan.next.startsWith(ORIGINAL));
});

test('install is idempotent', () => {
  const once = planInstall(ORIGINAL, adapter(), SOUL).next;
  const twice = planInstall(once, adapter(), SOUL);
  assert.equal(twice.action, 'unchanged');
  assert.equal(twice.next, once);
});

test('a changed SOUL path replaces the block in place instead of adding a second one', () => {
  const once = planInstall(ORIGINAL, adapter(), SOUL).next;
  const moved = planInstall(once, adapter(), '/elsewhere/SOUL.md');
  assert.equal(moved.action, 'replace');
  assert.equal([...moved.next.matchAll(/starlight-queen:start/g)].length, 1);
  assert.ok(moved.next.includes('/elsewhere/SOUL.md') && !moved.next.includes(SOUL));
  assert.ok(moved.next.startsWith(ORIGINAL));
});

test('text after the block is also left alone when the block is replaced', () => {
  const withTail = applyBlock(ORIGINAL, renderBlock(adapter(), SOUL), 'markdown-block') + '\n## Later section\nkeep me\n';
  const replaced = planInstall(withTail, adapter(), '/elsewhere/SOUL.md').next;
  assert.ok(replaced.endsWith('\n## Later section\nkeep me\n'));
});

test('remove restores the original text', () => {
  const installed = planInstall(ORIGINAL, adapter(), SOUL).next;
  assert.equal(removeBlock(installed), ORIGINAL);
  assert.equal(removeBlock(ORIGINAL), ORIGINAL, 'removing from a file without a block changes nothing');
});

test('a profile header goes on top, and remove restores the profile', () => {
  const hermes = adapter({ harness: 'hermes', strategy: 'profile-header', instruction_target: 'profiles/<name>/SOUL.md' });
  const installed = planInstall('# Profile\n', hermes, SOUL).next;
  assert.ok(installed.startsWith('<!-- starlight-queen:start harness=hermes -->'));
  assert.equal(removeBlock(installed), '# Profile\n');
});

test('a missing file is created with just the block', () => {
  const plan = planInstall(null, adapter(), SOUL);
  assert.equal(plan.action, 'create');
  assert.ok(findBlock(plan.next));
});

test('damaged markers are refused, never guessed at', () => {
  const onlyStart = 'a\n<!-- starlight-queen:start harness=codex -->\nb\n';
  assert.throws(() => planInstall(onlyStart, adapter(), SOUL), InstallError);
  const doubled = planInstall(ORIGINAL, adapter(), SOUL).next + planInstall(ORIGINAL, adapter(), SOUL).next;
  assert.throws(() => planInstall(doubled, adapter(), SOUL), /exactly one start and one end/);
  const reversed = '<!-- starlight-queen:end -->\n<!-- starlight-queen:start harness=codex -->';
  assert.throws(() => findBlock(reversed), InstallError);
});

test('a disabled seat cannot be installed', () => {
  assert.throws(() => planInstall(ORIGINAL, adapter({ harness: 'opencode', seat: 'disabled', instruction_target: '~/.config/opencode/AGENTS.md' }), SOUL), /seat disabled/);
});

async function queen(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('the CLI is a dry run until --write, then backs up and writes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'AGENTS.md');
  writeFileSync(target, ORIGINAL);

  const dry = await queen('adapter', 'install', '--harness', 'codex', '--target', target);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /dry run/);
  assert.equal(readFileSync(target, 'utf8'), ORIGINAL, 'a dry run writes nothing');
  assert.deepEqual(readdirSync(dir), ['AGENTS.md']);

  const live = await queen('adapter', 'install', '--harness', 'codex', '--target', target, '--write');
  assert.equal(live.code, 0, live.err);
  assert.equal(readFileSync(`${target}.bak`, 'utf8'), ORIGINAL, 'the backup holds the original');
  assert.ok(readFileSync(target, 'utf8').startsWith(ORIGINAL));
  assert.match(readFileSync(target, 'utf8'), /starlight-queen:start harness=codex/);

  const again = await queen('adapter', 'install', '--harness', 'codex', '--target', target, '--write');
  assert.match(again.out, /unchanged/);
  assert.equal(readdirSync(dir).length, 2, 'an unchanged install makes no new backup');

  const removed = await queen('adapter', 'remove', '--target', target, '--write');
  assert.equal(removed.code, 0, removed.err);
  assert.equal(readFileSync(target, 'utf8'), ORIGINAL);
});

test('the CLI refuses without a target, an unknown harness, and OpenCode', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'AGENTS.md');

  assert.equal((await queen('adapter', 'install', '--harness', 'codex')).code, 1, 'no guessing a default file');
  assert.equal((await queen('adapter', 'install', '--harness', 'nope', '--target', target)).code, 1);
  const opencode = await queen('adapter', 'install', '--harness', 'opencode', '--target', target, '--write');
  assert.equal(opencode.code, 1);
  assert.match(opencode.err, /seat disabled/);
  assert.equal(existsSync(target), false, 'a refused install leaves no file behind');
});

test('adapter list names every shipped harness and keeps OpenCode disabled', async () => {
  const list = await queen('adapter', 'list');
  assert.equal(list.code, 0, list.err);
  for (const h of ['claude-code', 'codex', 'hermes', 'opencode']) assert.match(list.out, new RegExp(h));
  assert.match(list.out, /opencode\s+seat disabled/);
});
