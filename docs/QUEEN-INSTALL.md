# Installing the Queen pointer into a harness

`starlight-queen adapter` puts a short block into an instruction file (for example `AGENTS.md`) that tells a session to read `queen/SOUL.md` first. The block is a pointer. It never copies the SOUL, so there is one SOUL.

```
starlight-queen adapter list
starlight-queen adapter install --harness codex --target ~/.codex/AGENTS.md            # dry run
starlight-queen adapter install --harness codex --target ~/.codex/AGENTS.md --write    # apply
starlight-queen adapter remove  --target ~/.codex/AGENTS.md --write
```

## What it guarantees

- **Dry run by default.** Nothing is written without `--write`.
- **You name the file.** `--target` is required; no default path is guessed.
- **Everything outside the markers is untouched**, byte for byte, including files that are not UTF-8. CRLF files get CRLF.
- **A backup first.** The exact bytes read are saved to `<file>.bak` (or `.bak.1`, `.bak.2`; an existing backup is never overwritten) before anything changes.
- **All or nothing.** The new content goes to a temporary file, the target is re-read to confirm it has not changed, and the temporary file is renamed over it.
- **Idempotent.** Installing twice changes nothing. A changed SOUL path updates the block in place.
- **Remove restores the file.** For a block this installer wrote (its start marker carries `sep=lf` or `sep=crlf`, the line ending it used), remove takes away the block and the one blank line and line ending install added. A block written by hand, including one copied from the dry-run preview (which carries no `sep=` tag), loses only itself. Do not type `sep=` into a block yourself; it is the installer's claim that it added the lines around it.
- **Refuses what it cannot do safely:** damaged or repeated markers (case variants included), an append install into a non-empty file with no final newline (a profile header has no such limit), a marker quoted inside ordinary text rather than standing on its own line, a symlink to a missing file, and any harness whose seat is `disabled` (OpenCode).

## Known limits

- A program that writes the file in the few milliseconds between the final re-read and the rename can have its edit replaced. No filesystem call closes that window (git has the same one). Do not install while an editor is saving the file.
- Nothing here has been run against a live `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` or Hermes profile. The tests use temporary files.
