# Queen adapter: Codex

Status: draft, revision 1, 2026-12-10. Author: Claude. Review state: unreviewed.

This adapter does not define a Queen. The identity, gates and first moves live in `queen/SOUL.md`. Read that file first.

## How it connects

Instruction target: `~/.codex/AGENTS.md`

Add a marker-bounded block to the Codex instruction file that tells the session to read `queen/SOUL.md` first when placed into a swarm. Safety settings in the Codex config stay as the owner set them.

## What this harness brings

This lists what the adapter files do. Nothing here was exercised against a live session.

- Points the harness at queen/SOUL.md through ~/.codex/AGENTS.md using a marker-bounded block
- Intended role, an assumption to confirm in a live session: multi-file implementation in isolated worktrees, one writer each

## Limitations

- The cloud lane needs a Codex environment per repository, and none is mapped for the repositories this adapter targets as of 2026-12-10
- Merges only where the repository's own merge policy allows it
- Approval policy and sandbox settings in ~/.codex/config.toml are preserved, never overwritten
- This adapter text is checked by the conformance test only, not yet against a live Codex session

## Conformance

`npm test` runs `src/swarm/queen-adapter-codex.test.ts`. It checks that `adapters/codex/adapter.json` parses, that this file points at `queen/SOUL.md` and names its instruction target, that it has a Limitations section, that it does not restate the Queen identity, and that `queen/SOUL.md` still has the sections adapters rely on.
