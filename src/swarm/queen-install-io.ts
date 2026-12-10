/**
 * queen-install-io.ts: the file side of an install. Order matters and is the point:
 *   1. back up the exact bytes that were read, under a name that cannot already exist;
 *   2. write the new content to a temporary file beside the target;
 *   3. re-read the target; if it changed since the first read, stop and replace nothing;
 *   4. rename the temporary file over the target in one step.
 * A failure at any point leaves the original file as it was. The check in step 3 narrows the window
 * for a concurrent edit to the time between that read and the rename; no filesystem call closes it
 * (git has the same window). Do not run an install while another program is writing the file.
 */

import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { InstallError } from './queen-install';

export interface CommitHooks {
  /** Runs after the backup and the temporary file exist and before the target is checked and replaced. For tests. */
  beforeCommit?: () => void;
}

/** The target resolved through symlinks, so the real file is the one replaced. */
export function realTarget(target: string): string {
  if (existsSync(target)) return realpathSync(target);
  if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new InstallError(`${target} is a symlink to a file that does not exist; fix or remove the link first`);
  }
  return resolve(target);
}

/** The file as a binary string (every byte kept), or null when it does not exist. */
export function readBinary(target: string): string | null {
  const real = realTarget(target);
  return existsSync(real) ? readFileSync(real).toString('latin1') : null;
}

function writeBackup(real: string, snapshot: string): string {
  for (let n = 0; n < 1000; n += 1) {
    const path = n === 0 ? `${real}.bak` : `${real}.bak.${n}`;
    try {
      writeFileSync(path, Buffer.from(snapshot, 'latin1'), { flag: 'wx' });
      return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new InstallError('could not find a free backup name; clear old .bak files and run again');
}

export function commitText(target: string, snapshot: string | null, next: string, hooks: CommitHooks = {}): { backup: string | null } {
  const real = realTarget(target);
  mkdirSync(dirname(real), { recursive: true });
  const backup = snapshot === null ? null : writeBackup(real, snapshot);
  const tmp = `${real}.queen-tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, Buffer.from(next, 'latin1'), { flag: 'wx' });
  try {
    if (snapshot !== null) chmodSync(tmp, statSync(real).mode & 0o7777);
    hooks.beforeCommit?.();
    const now = existsSync(real) ? readFileSync(real).toString('latin1') : null;
    if (now !== snapshot) throw new InstallError('the file changed while the install was running; nothing was replaced, run it again');
    renameSync(tmp, real);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // the temporary file is already gone
    }
    throw e;
  }
  return { backup };
}
