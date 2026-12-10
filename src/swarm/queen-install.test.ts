import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { main } from './queen-cli';
import { parseQueenAdapter } from './queen-adapter';
import { InstallError, applyBlock, findBlock, planInstall, removeBlock, renderBlock } from './queen-install';
import { commitText } from './queen-install-io';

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

test('the block is exactly a pointer to the SOUL, not a copy of it', () => {
  assert.equal(
    renderBlock(adapter(), SOUL),
    [
      '<!-- starlight-queen:start harness=codex sep=lf -->',
      "When this session is placed into a swarm, read `/work/queen/SOUL.md` first. It holds the Queen's identity, her human gates and her first moves.",
      'Harness notes for codex: adapters/codex/ADAPTER.md. Do not copy the SOUL into this file.',
      '<!-- starlight-queen:end -->',
    ].join('\n'),
  );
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
  const withTail = planInstall(ORIGINAL, adapter(), SOUL).next + '\n## Later section\nkeep me\n';
  const replaced = planInstall(withTail, adapter(), '/elsewhere/SOUL.md').next;
  assert.ok(replaced.endsWith('\n## Later section\nkeep me\n'));
});

test('install then remove returns the original exactly, whatever the trailing lines or line endings', () => {
  for (const original of ['# A\n', '# A\n\n', '# A\n\n\n', 'one\r\ntwo\r\n', 'one\r\ntwo\r\n\r\n', '\n# starts blank\n', 'one\r\ntwo\n', 'one\ntwo\r\n']) {
    const installed = planInstall(original, adapter(), SOUL).next;
    assert.equal(removeBlock(installed), original, JSON.stringify(original));
  }
  assert.equal(removeBlock(ORIGINAL), ORIGINAL, 'removing from a file without a block changes nothing');
});

test('CRLF files get CRLF added and no bare LF', () => {
  const crlf = 'one\r\ntwo\r\n';
  const next = planInstall(crlf, adapter(), SOUL).next;
  assert.ok(next.startsWith(crlf));
  assert.equal(next.replace(/\r\n/g, '').includes('\n'), false, 'every line ending the installer added is CRLF');
});

test('a profile header goes on top, and remove restores the profile exactly', () => {
  const hermes = adapter({ harness: 'hermes', strategy: 'profile-header', instruction_target: 'profiles/<name>/SOUL.md' });
  for (const profile of ['# Profile\n', '\n# starts blank\n', '']) {
    const installed = planInstall(profile, hermes, SOUL).next;
    assert.ok(installed.startsWith('<!-- starlight-queen:start harness=hermes sep=lf -->'));
    assert.equal(removeBlock(installed), profile, JSON.stringify(profile));
  }
});

test('a missing file is created with just the block', () => {
  const plan = planInstall(null, adapter(), SOUL);
  assert.equal(plan.action, 'create');
  assert.ok(findBlock(plan.next));
});

test('text a user adds after a created file survives remove, including a leading blank line', () => {
  const created = planInstall(null, adapter(), SOUL).next;
  assert.equal(removeBlock(created), '');
  const edited = created + '\n# Notes\n';
  assert.equal(removeBlock(edited), '\n# Notes\n');
});

test('a file with no final newline is refused rather than reshaped', () => {
  assert.throws(() => planInstall('no newline at the end', adapter(), SOUL), /does not end with a newline/);
});

test('damaged markers are refused, never guessed at', () => {
  assert.throws(() => planInstall('a\n<!-- starlight-queen:start harness=codex -->\nb\n', adapter(), SOUL), InstallError);
  const one = planInstall(ORIGINAL, adapter(), SOUL).next;
  assert.throws(() => planInstall(one + one, adapter(), SOUL), /exactly one start and one end/);
  assert.throws(() => findBlock('<!-- starlight-queen:end -->\n<!-- starlight-queen:start harness=codex -->'), InstallError);
  for (const mangled of ['<!-- starlight-queen:start-->', '<!--starlight-queen:end-->', '<!-- starlight-queen:start harness=Codex -->', '<!-- Starlight-Queen:START harness=codex -->', '<!-- starlight-queen: start harness=codex -->', '<!-- starlight queen:end -->', '<!-- starlight-queen:star harness=codex sep=lf -->', '<!-- starlight-queen: -->']) {
    assert.throws(() => planInstall(`${ORIGINAL}${mangled}\n`, adapter(), SOUL), /malformed/, mangled);
  }
});

test('a block written by hand loses only itself on remove, never the lines around it', () => {
  const handWritten = 'before\n\n<!-- starlight-queen:start harness=codex -->\nnote\n<!-- starlight-queen:end -->\n\nafter\n';
  assert.equal(removeBlock(handWritten), 'before\n\n\n\nafter\n');
});

test('replacing a hand-written block and then removing it still loses nothing around it', () => {
  const handWritten = 'before\n\n<!-- starlight-queen:start harness=codex -->\nold\n<!-- starlight-queen:end -->\n\nafter\n';
  const replaced = planInstall(handWritten, adapter(), SOUL);
  assert.equal(replaced.action, 'replace');
  assert.ok(replaced.next.startsWith('before\n\n<!-- starlight-queen:start harness=codex -->') && replaced.next.endsWith('\n\nafter\n'));
  assert.ok(!replaced.next.includes('sep='), 'it stays a hand-written block');
  assert.equal(removeBlock(replaced.next), 'before\n\n\n\nafter\n');
  const again = planInstall(replaced.next, adapter(), SOUL);
  assert.equal(again.action, 'unchanged');
});

test('a marker quoted inside ordinary text is refused, not treated as a live block', () => {
  const prose = 'Docs: start with `<!-- starlight-queen:start harness=codex -->` and finish with `<!-- starlight-queen:end -->`.\nMore text.\n';
  assert.throws(() => planInstall(prose, adapter(), SOUL), /malformed/);
  assert.throws(() => removeBlock(prose), /malformed/);
});

test('a profile header may be added to a file with no final newline, and remove restores it', () => {
  const hermes = adapter({ harness: 'hermes', strategy: 'profile-header', instruction_target: 'profiles/<name>/SOUL.md' });
  const installed = planInstall('# Profile, no newline', hermes, SOUL).next;
  assert.equal(removeBlock(installed), '# Profile, no newline');
});

test('a copy of the dry-run preview is a hand-written block and loses nothing around it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dry = await queen('adapter', 'install', '--harness', 'codex', '--target', join(dir, 'AGENTS.md'));
  assert.ok(!dry.out.includes('sep='), 'the preview carries no ownership tag');
  const preview = dry.out.split('\n').filter((l) => !l.startsWith('(the written') && !l.startsWith('install:') && !l.startsWith('dry run'));
  const pasted = 'before\n\n' + preview.join('\n') + '\nafter\n';
  assert.equal(removeBlock(pasted), 'before\n\n\nafter\n');
});

test('a disabled seat cannot be installed', () => {
  assert.throws(() => planInstall(ORIGINAL, adapter({ harness: 'opencode', seat: 'disabled', instruction_target: '~/.config/opencode/AGENTS.md' }), SOUL), /seat disabled/);
});

test('a backup is made first, the target is untouched until the end, and the swap is all or nothing', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-io-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'AGENTS.md');
  writeFileSync(target, ORIGINAL);
  let seen = '';
  commitText(target, ORIGINAL, 'NEW\n', {
    beforeCommit: () => {
      assert.equal(readFileSync(`${target}.bak`, 'latin1'), ORIGINAL, 'the backup already holds the original');
      assert.equal(readFileSync(target, 'latin1'), ORIGINAL, 'the target has not been touched yet');
      seen = 'checked';
    },
  });
  assert.equal(seen, 'checked');
  assert.equal(readFileSync(target, 'latin1'), 'NEW\n');
  assert.deepEqual(readdirSync(dir).sort(), ['AGENTS.md', 'AGENTS.md.bak'], 'no temporary file is left behind');
});

test('a concurrent edit stops the install and keeps the edit', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-io-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'AGENTS.md');
  writeFileSync(target, ORIGINAL);
  assert.throws(
    () => commitText(target, ORIGINAL, 'NEW\n', { beforeCommit: () => writeFileSync(target, ORIGINAL + 'edited meanwhile\n') }),
    /changed while the install was running/,
  );
  assert.equal(readFileSync(target, 'utf8'), ORIGINAL + 'edited meanwhile\n', 'the other edit survives');
  assert.deepEqual(readdirSync(dir).sort(), ['AGENTS.md', 'AGENTS.md.bak'], 'the temporary file is cleaned up');
});

test('a backup that already exists is never overwritten', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-io-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'AGENTS.md');
  writeFileSync(target, ORIGINAL);
  writeFileSync(`${target}.bak`, 'older backup');
  const { backup } = commitText(target, ORIGINAL, 'NEW\n');
  assert.equal(readFileSync(`${target}.bak`, 'utf8'), 'older backup');
  assert.equal(backup, `${target}.bak.1`);
  assert.equal(readFileSync(`${target}.bak.1`, 'utf8'), ORIGINAL);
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

test('bytes outside the block survive even when they are not valid UTF-8', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'AGENTS.md');
  const original = Buffer.concat([Buffer.from('caf'), Buffer.from([0xe9, 0xff, 0xfe]), Buffer.from(' ü\n', 'utf8')]);
  writeFileSync(target, original);

  const live = await queen('adapter', 'install', '--harness', 'codex', '--target', target, '--write');
  assert.equal(live.code, 0, live.err);
  const installed = readFileSync(target);
  assert.ok(installed.subarray(0, original.length).equals(original), 'the original bytes are unchanged');

  const removed = await queen('adapter', 'remove', '--target', target, '--write');
  assert.equal(removed.code, 0, removed.err);
  assert.ok(readFileSync(target).equals(original), 'remove returns the exact original bytes');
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

test('a bad flag or an unreadable target is a clean exit 1, never a throw', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'queen-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bad = await queen('adapter', 'install', '--harness', 'codex', '--target', join(dir, 'x'), '--bogus');
  assert.equal(bad.code, 1);
  assert.match(bad.err, /^adapter: /m);
  const missing = await queen('adapter', 'remove', '--target', join(dir, 'nope.md'));
  assert.equal(missing.code, 1);
});

test('adapter list names every shipped harness and keeps OpenCode disabled', async () => {
  const list = await queen('adapter', 'list');
  assert.equal(list.code, 0, list.err);
  for (const h of ['claude-code', 'codex', 'hermes', 'opencode']) assert.match(list.out, new RegExp(h));
  assert.match(list.out, /opencode\s+seat disabled/);
});

test('applyBlock on a file without a trailing newline throws before anything is written', () => {
  assert.throws(() => applyBlock('x', 'B', 'markdown-block', '\n'), InstallError);
});
