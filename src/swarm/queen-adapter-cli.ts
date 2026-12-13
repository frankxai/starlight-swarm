/**
 * queen-adapter-cli.ts: `starlight-queen adapter list | install | remove`.
 * A dry run unless --write. Every failure, including a bad flag, returns exit 1 with a message.
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { parseQueenAdapter } from './queen-adapter';
import { InstallError, planInstall, removeBlock, renderBlock } from './queen-install';
import { commitText, readBinary } from './queen-install-io';
import type { CliIo } from './queen-cli';

const CLI_NAME = 'starlight-queen';
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

export async function adapterCommand(rest: string[], io: CliIo): Promise<number> {
  try {
      const [sub, ...flags] = rest;
      const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
      const harnesses = ['antigravity', 'claude-code', 'codex', 'hermes', 'opencode'];
      const loadAdapter = (harness: string) => parseQueenAdapter(readJson(join(repoRoot, 'adapters', harness, 'adapter.json')));
      if (sub === 'list') {
        for (const h of harnesses) {
          const a = loadAdapter(h);
          io.out(`${a.harness.padEnd(12)} seat ${a.seat.padEnd(8)} ${a.strategy.padEnd(15)} ${a.instruction_target}`);
        }
        return 0;
      }
      if (sub !== 'install' && sub !== 'remove') { io.err(`usage: ${CLI_NAME} adapter list | install --harness h --target <file> [--soul f] [--write] | remove --target <file> [--write]`); return 1; }
      const { values } = parseArgs({
        args: flags,
        options: { harness: { type: 'string' }, target: { type: 'string' }, soul: { type: 'string' }, write: { type: 'boolean', default: false } },
      });
      if (!values.target) { io.err('--target <file> is required: say exactly which file to change; nothing is guessed'); return 1; }
      const target = resolve(values.target);
      let existing: string | null;
      try {
        existing = readBinary(target);
      } catch (e) {
        io.err(`cannot read ${target}: ${(e as Error).message}`);
        return 1;
      }
      let next: string;
      let summary: string;
      try {
        if (sub === 'install') {
          if (!values.harness || !harnesses.includes(values.harness)) { io.err(`--harness must be one of ${harnesses.join(', ')}`); return 1; }
          const soul = resolve(values.soul ?? join(repoRoot, 'queen', 'SOUL.md'));
          if (!existsSync(soul)) { io.err(`SOUL not found at ${soul}; pass --soul`); return 1; }
          const plan = planInstall(existing, loadAdapter(values.harness), soul);
          next = plan.next;
          summary = plan.action;
          if (!values.write) {
            // Shown without the sep= tag on purpose: that tag is the installer's claim that it added the lines around the block, and a copy of this preview must not make the claim.
            io.out(renderBlock(loadAdapter(values.harness), soul, '\n', false));
            io.out('(the written marker also records the line ending the installer used)');
          }
        } else {
          if (existing === null) { io.err(`cannot read ${target}`); return 1; }
          next = removeBlock(existing);
          summary = next === existing ? 'unchanged' : 'remove';
        }
      } catch (e) {
        if (e instanceof InstallError) { io.err(`refusing: ${e.message}`); return 1; }
        throw e;
      }
      io.out(`${sub}: ${summary} -> ${target}`);
      if (!values.write) { io.out('dry run: nothing was written; add --write to apply'); return 0; }
      if (summary === 'unchanged') return 0;
      try {
        const { backup } = commitText(target, existing, next);
        if (backup) io.out(`backup: ${backup}`);
      } catch (e) {
        io.err(`failed, the original file is untouched: ${(e as Error).message}`);
        return 1;
      }
      io.out(`wrote: ${target}`);
      return 0;
  } catch (e) {
    io.err(`adapter: ${(e as Error).message}`);
    return 1;
  }
}
