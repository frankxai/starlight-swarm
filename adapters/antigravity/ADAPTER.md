# Queen adapter: Antigravity

Status: ready for review, 2026-12-13. Author: Antigravity.

This adapter does not define a Queen. The identity, gates and first moves live in `queen/SOUL.md`. Read that file first.

## How it connects

Instruction target: `~/.gemini/config/AGENTS.md`

It installs a marker-bounded pointer block into `~/.gemini/config/AGENTS.md` and pairs with the `/si` v2 frontier router (`starlight-queen si`) and reusable `workflows/antigravity/*.py` workflow scripts.

## What this harness brings

- Points Antigravity / Gemini sessions at `queen/SOUL.md` via `~/.gemini/config/AGENTS.md`
- Progressive-disclosure routing (`starlight-queen si`) that caps Turn-0 skill loading to at most three relevant skills per task
- Typed Python `run_workflow` orchestration (`phase`, `parallel`, `pipeline`, strict JSON schemas) with ephemeral `branch`/`share` worktree isolation
- Cross-provider exact-SHA verification via `pr-gate.mjs` for PRs authored by Codex, Claude Code, OpenCode, or DeepSeek

## Limitations

- Cannot sign or self-merge any pull request whose maker is Antigravity or Gemini (`maker != checker`)
- Built-in CLI slash modes (`/goal`, `/boost`, `/plan`, `/schedule`) are user-only and cannot be triggered programmatically
- `run_workflow` orchestration requires Python 3.8+ on `PATH` and halts fail-closed on Doctrine 0 human gates (money, credentials, DNS, external sends, `FRANK_PATHS`, destructive ops)
- Conformance is verified by `src/swarm/queen-adapter-antigravity.test.ts` and local CLI / `run_workflow` smoke checks

## Conformance

`npm test` runs `src/swarm/queen-adapter-antigravity.test.ts`. It checks that `adapters/antigravity/adapter.json` parses, that this document points at `queen/SOUL.md` and names `~/.gemini/config/AGENTS.md`, that it includes `## Limitations`, that it does not restate the Queen identity, and that `queen/SOUL.md` keeps the sections adapters rely on.
