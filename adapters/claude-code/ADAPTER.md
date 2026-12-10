# Queen adapter: Claude Code

Status: draft, revision 1, 2026-12-10. Author: Claude. Review state: unreviewed.

This adapter does not define a Queen. The identity, gates and first moves live in `queen/SOUL.md`. Read that file first.

## How it connects

Instruction target: `~/.claude/CLAUDE.md`

Add a marker-bounded block to the Claude Code instruction file that tells the session to read `queen/SOUL.md` first when placed into a swarm. Content outside the markers is never touched, and a `.bak` is written before any change.

## What this harness brings

Source: the estate harness matrix, 2026-12-10. None of these was exercised against a live session for this adapter.

- Judgment, doctrine and the independent read when the maker is a different provider (per the estate harness matrix; not exercised in a live session)
- Agents, hooks, skills and MCP servers configured under ~/.claude (per the estate harness matrix; not exercised in a live session)
- Cloud one-shot routines for review lanes (per the estate harness matrix; not exercised in a live session)

## Limitations

- Cannot sign a pull request whose maker is a Claude model, whatever harness ran it; the reviewer must come from a different provider than the maker
- A cloud routine attaches every claude.ai account connector by default, so scope it in the brief
- This adapter text is checked by the conformance test only, not yet against a live Claude Code session

## Conformance

`npm test` runs `src/swarm/queen-adapter-claude-code.test.ts`. It checks that `adapters/claude-code/adapter.json` parses, that this file points at `queen/SOUL.md` and names its instruction target, that it has a Limitations section, that it does not restate the Queen identity, and that `queen/SOUL.md` still has the sections adapters rely on.
