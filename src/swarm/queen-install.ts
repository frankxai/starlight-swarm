/**
 * queen-install.ts: put a pointer to queen/SOUL.md into a harness instruction file, and take it out again.
 *
 * The block is a pointer, never a copy, so there is still exactly one SOUL. Everything outside
 * the markers is left byte for byte as it was. The functions here are pure (text in, text out);
 * the CLI does the file work and writes a `.bak` before it changes anything.
 */

import type { QueenAdapter } from './queen-adapter';

const startMarker = (harness: string): string => `<!-- starlight-queen:start harness=${harness} -->`;
const END_MARKER = '<!-- starlight-queen:end -->';
const START_PATTERN = /<!-- starlight-queen:start [^>]*-->/g;
const END_PATTERN = /<!-- starlight-queen:end -->/g;

export class InstallError extends Error {}

/** The text between (and including) the markers. A pointer to the SOUL and the adapter note, nothing more. */
export function renderBlock(adapter: QueenAdapter, soulPath: string): string {
  return [
    startMarker(adapter.harness),
    `When this session is placed into a swarm, read \`${soulPath}\` first. It holds the Queen's identity, her human gates and her first moves.`,
    `Harness notes for ${adapter.harness}: adapters/${adapter.harness}/ADAPTER.md. Do not copy the SOUL into this file.`,
    END_MARKER,
  ].join('\n');
}

interface Span {
  start: number;
  end: number;
}

/** The one marked span in `text`, or null. Throws when the markers are unpaired, repeated or reversed. */
export function findBlock(text: string): Span | null {
  const starts = [...text.matchAll(START_PATTERN)];
  const ends = [...text.matchAll(END_PATTERN)];
  if (starts.length === 0 && ends.length === 0) return null;
  if (starts.length !== 1 || ends.length !== 1) {
    throw new InstallError(`expected exactly one start and one end marker, found ${starts.length} start and ${ends.length} end; fix the file by hand`);
  }
  const start = starts[0].index ?? 0;
  const endMatch = ends[0];
  const end = (endMatch.index ?? 0) + endMatch[0].length;
  if (end <= start) throw new InstallError('the end marker comes before the start marker; fix the file by hand');
  return { start, end };
}

/** Insert or replace the block. Idempotent: applying the same block twice changes nothing. */
export function applyBlock(existing: string | null, block: string, strategy: QueenAdapter['strategy']): string {
  const text = existing ?? '';
  const span = findBlock(text);
  if (span) return text.slice(0, span.start) + block + text.slice(span.end);
  if (text === '') return block + '\n';
  if (strategy === 'profile-header') return block + '\n\n' + text;
  const separator = text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  return text + separator + block + '\n';
}

/** Take the block out and close the gap it leaves, restoring the text that was there before an install. */
export function removeBlock(existing: string): string {
  const span = findBlock(existing);
  if (!span) return existing;
  const before = existing.slice(0, span.start);
  const after = existing.slice(span.end);
  if (before === '') return after.replace(/^\n{1,2}/, '');
  if (after.replace(/^\n/, '') === '') return before.replace(/\n{1,2}$/, '\n');
  return before + after.replace(/^\n/, '');
}

export interface InstallPlan {
  action: 'create' | 'append' | 'replace' | 'unchanged';
  next: string;
}

export function planInstall(existing: string | null, adapter: QueenAdapter, soulPath: string): InstallPlan {
  if (adapter.harness === 'opencode' || adapter.seat === 'disabled') {
    throw new InstallError(`${adapter.harness} has its seat ${adapter.seat === 'disabled' ? 'disabled' : 'restricted'}; enabling a chair is the repository owner's decision, not an install step`);
  }
  const next = applyBlock(existing, renderBlock(adapter, soulPath), adapter.strategy);
  if (existing === null) return { action: 'create', next };
  if (next === existing) return { action: 'unchanged', next };
  return { action: findBlock(existing) ? 'replace' : 'append', next };
}
