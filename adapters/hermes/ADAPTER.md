# Queen adapter: Hermes Agent

Status: draft, revision 1, 2026-12-10. Author: Claude. Review state: unreviewed.

This adapter does not define a Queen. The identity, gates and first moves live in `queen/SOUL.md`. Read that file first.

## How it connects

Instruction target: `profiles/<name>/SOUL.md`

Write a header into the profile SOUL file that points at `queen/SOUL.md`. The header names the file and nothing else; it carries no identity text of its own.

## What this harness brings

Source: the estate harness matrix, 2026-12-10. None of these was exercised against a live session for this adapter.

- Cron, Telegram and memory: the clock of the swarm (per the estate harness matrix; not exercised in a live session)
- Per-profile skills and a profile SOUL header (per the estate harness matrix; not exercised in a live session)

## Limitations

- Does not dispatch and does not merge
- The profile SOUL header is a projection of queen/SOUL.md; edit the queen file and do not fork a second soul into the profile
- The existing Hermes hand adapter compiles disabled jobs only; this adapter enables no schedule and registers no cron
- This adapter text is checked by the conformance test only, not yet against a live Hermes profile

## Conformance

`npm test` runs `src/swarm/queen-adapter-hermes.test.ts`. It checks that `adapters/hermes/adapter.json` parses, that this file points at `queen/SOUL.md` and names its instruction target, that it has a Limitations section, that it does not restate the Queen identity, and that `queen/SOUL.md` still has the sections adapters rely on.
