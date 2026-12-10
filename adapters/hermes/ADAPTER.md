# Queen adapter: Hermes Agent

Status: draft, revision 1, 2026-12-10. Author: Claude. Review state: unreviewed.

This adapter does not define a Queen. The identity, gates and first moves live in `queen/SOUL.md`. Read that file first.

## How it connects

Instruction target: `profiles/<name>/SOUL.md`

Write a header into the profile SOUL file that points at `queen/SOUL.md`. The header names the file and nothing else; it carries no identity text of its own.

## What this harness brings

This lists what the adapter files do. Nothing here was exercised against a live session.

- Points the harness at queen/SOUL.md through profiles/<name>/SOUL.md using a profile header
- Intended role, an assumption to confirm in a live session: the clock of the swarm; this adapter enables no schedule

## Limitations

- Does not dispatch and does not merge
- The profile SOUL header is a projection of queen/SOUL.md; edit the queen file and do not fork a second soul into the profile
- This adapter enables no schedule and registers no cron. For how scheduled Hand jobs are compiled, read `src/swarm/hermes-hand-adapter.ts` and its test; this adapter does not rely on or re-verify that behaviour
- This adapter text is checked by the conformance test only, not yet against a live Hermes profile

## Conformance

`npm test` runs `src/swarm/queen-adapter-hermes.test.ts`. It checks that `adapters/hermes/adapter.json` parses, that this file points at `queen/SOUL.md` and names its instruction target, that it has a Limitations section, that it does not restate the Queen identity, and that `queen/SOUL.md` still has the sections adapters rely on.
