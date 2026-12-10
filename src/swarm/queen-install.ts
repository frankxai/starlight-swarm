/**
 * queen-install.ts: put a pointer to queen/SOUL.md into a harness instruction file, and take it out again.
 *
 * The block is a pointer, never a copy, so there is still exactly one SOUL. Everything outside the
 * markers is left byte for byte as it was.
 *
 * Text handling: callers pass file content as a "binary string" (Buffer.toString('latin1')), so
 * every byte round-trips whatever encoding the user's file has. The block is converted into the same
 * form before it is inserted. Line endings follow the file: CRLF files get CRLF, everything else LF.
 *
 * Install always adds exactly one blank line before the block and one line ending after it and marks
 * the block with sep=lf or sep=crlf, the line ending it used. Remove takes away exactly that for a marked block, so install then remove
 * returns the original file. A block without sep= was written by hand: only the block itself goes.
 */

import type { QueenAdapter } from './queen-adapter';

const startMarker = (harness: string, eol: string, withSep: boolean): string =>
  `<!-- starlight-queen:start harness=${harness}${withSep ? ` sep=${eol === '\r\n' ? 'crlf' : 'lf'}` : ''} -->`;
const END_MARKER = '<!-- starlight-queen:end -->';
// Markers count only as whole lines. A marker quoted inside prose or a code span is found by the loose
// search below but not by these, so the file is refused instead of a stretch of user text being replaced.
const START_EXACT = /^<!-- starlight-queen:start harness=[a-z-]+( sep=(lf|crlf))? -->(?=\r?$)/gm;
const END_EXACT = /^<!-- starlight-queen:end -->(?=\r?$)/gm;
const START_LOOSE = /starlight[-_ ]?queen\s*:\s*start/gi;
const END_LOOSE = /starlight[-_ ]?queen\s*:\s*end/gi;

export class InstallError extends Error {}

/** Re-encode ordinary text into the binary-string form the file content uses. */
export const toBinary = (text: string): string => Buffer.from(text, 'utf8').toString('latin1');

/** The line ending of the file's last line break, which is the one a new block should match. */
export function detectEol(text: string): string {
  const last = text.lastIndexOf('\n');
  return last > 0 && text[last - 1] === '\r' ? '\r\n' : '\n';
}

/** The lines between (and including) the markers, joined with `eol`. A pointer and a note, nothing more. */
export function renderBlock(adapter: QueenAdapter, soulPath: string, eol = '\n', withSep = true): string {
  return [
    startMarker(adapter.harness, eol, withSep),
    `When this session is placed into a swarm, read \`${soulPath}\` first. It holds the Queen's identity, her human gates and her first moves.`,
    `Harness notes for ${adapter.harness}: adapters/${adapter.harness}/ADAPTER.md. Do not copy the SOUL into this file.`,
    END_MARKER,
  ].join(eol);
}

interface Span {
  start: number;
  end: number;
  /** True when the installer wrote this block, so it also added the separator that surrounds it. */
  installed: boolean;
  /** The line ending recorded in the marker, or null for a block written by hand. */
  eol: string | null;
}

/** The one marked span in `text`, or null. Throws on anything that is not exactly one clean pair. */
export function findBlock(text: string): Span | null {
  const looseStarts = (text.match(START_LOOSE) ?? []).length;
  const looseEnds = (text.match(END_LOOSE) ?? []).length;
  if (looseStarts === 0 && looseEnds === 0) return null;
  const starts = [...text.matchAll(START_EXACT)];
  const ends = [...text.matchAll(END_EXACT)];
  if (starts.length !== looseStarts || ends.length !== looseEnds) {
    throw new InstallError('a Queen marker is present but malformed; fix the file by hand');
  }
  if (starts.length !== 1 || ends.length !== 1) {
    throw new InstallError(`expected exactly one start and one end marker, found ${starts.length} start and ${ends.length} end; fix the file by hand`);
  }
  const start = starts[0].index ?? 0;
  const end = (ends[0].index ?? 0) + ends[0][0].length;
  if (end <= start) throw new InstallError('the end marker comes before the start marker; fix the file by hand');
  const recorded = starts[0][2];
  return { start, end, installed: recorded !== undefined, eol: recorded === undefined ? null : recorded === 'crlf' ? '\r\n' : '\n' };
}

/** Insert or replace the block. Idempotent: applying the same block twice changes nothing. */
export function applyBlock(existing: string, block: string, strategy: QueenAdapter['strategy'], eol: string): string {
  const span = findBlock(existing);
  if (span) return existing.slice(0, span.start) + block + existing.slice(span.end);
  // An empty file gets the same layout as a header install, so remove can always take exactly two line endings after the block and never one the user added.
  if (existing === '') return block + eol + eol;
  if (strategy === 'profile-header') return block + eol + eol + existing;
  if (!existing.endsWith('\n')) {
    throw new InstallError('the file does not end with a newline; add one first, the installer will not change your text');
  }
  return existing + eol + block + eol;
}

/** Take the block out, plus exactly the separator install added, so the original file comes back. */
export function removeBlock(existing: string): string {
  const span = findBlock(existing);
  if (!span) return existing;
  if (!span.installed) return existing.slice(0, span.start) + existing.slice(span.end);
  const eol = span.eol ?? detectEol(existing);
  let before = existing.slice(0, span.start);
  let after = existing.slice(span.end);
  if (after.startsWith(eol)) after = after.slice(eol.length);
  if (before === '') {
    if (after.startsWith(eol)) after = after.slice(eol.length);
  } else if (before.endsWith(eol + eol)) {
    before = before.slice(0, before.length - eol.length);
  }
  return before + after;
}

export interface InstallPlan {
  action: 'create' | 'append' | 'replace' | 'unchanged';
  next: string;
}

/** `existing` is null for a missing file, otherwise the file as a binary string. */
export function planInstall(existing: string | null, adapter: QueenAdapter, soulPath: string): InstallPlan {
  if (adapter.harness === 'opencode' || adapter.seat === 'disabled') {
    throw new InstallError(`${adapter.harness} has its seat ${adapter.seat === 'disabled' ? 'disabled' : 'restricted'}; enabling a chair is the repository owner's decision, not an install step`);
  }
  const text = existing ?? '';
  const found = existing === null ? null : findBlock(existing);
  const eol = found?.eol ?? detectEol(text);
  // Replacing a block that was written by hand keeps it a hand-written block, so remove will not strip lines the installer never added.
  const block = toBinary(renderBlock(adapter, soulPath, eol, found ? found.installed : true));
  const next = applyBlock(text, block, adapter.strategy, eol);
  if (existing === null) return { action: 'create', next };
  if (next === existing) return { action: 'unchanged', next };
  return { action: findBlock(existing) ? 'replace' : 'append', next };
}
