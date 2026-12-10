# Queen adapter: OpenCode

Status: draft, revision 1, 2026-12-10. Author: Claude. Review state: unreviewed.

This adapter does not define a Queen. The identity, gates and first moves live in `queen/SOUL.md`. Read that file first.

## How it connects

Instruction target: `~/.config/opencode/AGENTS.md`

Candidate instruction file only. Do not install it as the chair. Nothing in this adapter enables OpenCode; it only records what a filler lane may read.

## What this harness brings

This lists what the adapter files do. Nothing here was exercised against a live session.

- Points the harness at queen/SOUL.md through ~/.config/opencode/AGENTS.md using a marker-bounded block, only if the owner enables the seat
- Intended role, an assumption to confirm in a live session: non-secret filler work only

## Limitations

- Disabled as chair. Enabling it is the repository owner's decision, not a test result
- Never handles a secret, money, vault, identity or canon card
- A global skill vector for OpenCode is unproven
- This adapter text is checked by the conformance test only, not yet against a live OpenCode session

## Conformance

`npm test` runs `src/swarm/queen-adapter-opencode.test.ts`. It checks that `adapters/opencode/adapter.json` parses, that this file points at `queen/SOUL.md` and names its instruction target, that it has a Limitations section, that it does not restate the Queen identity, and that `queen/SOUL.md` still has the sections adapters rely on.
