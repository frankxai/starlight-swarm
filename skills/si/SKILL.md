---
name: si
description: >-
  One-front-door Starlight Intelligence v2 router (/si <ask>) working identically
  across Antigravity, Claude Code, and Codex. Deterministically classifies mode
  (think, ship, sweep, launch), lane, max three progressive skills, Doctrine 0
  human gates, bounded loop contracts, and maker-not-checker verification.
metadata:
  version: 2.1.0
  domain: orchestration
  harnesses: antigravity, claude-code, codex
---

# /si — Starlight Cross-Harness Frontier Router (v2.1)

One front door for **Antigravity**, **Claude Code**, and **Codex**. Pass plain language after `/si`; this router deterministically picks the topology, progressive skills (hard cap of three), specialist roles, bounded loops, and verification gates.

## Protocol

### 1. Route deterministically first
Run the kernel router on the user's ask:

```powershell
node C:/Users/frank/starlight/repos/starlight-swarm/bin/starlight-queen.mjs si "<ask>" --json
```

(If `si` is not yet merged on `starlight-swarm/main`, use `C:/Users/frank/starlight/worktrees/starlight-swarm-si-v2/bin/starlight-queen.mjs`.)

Parse the returned `starlight.si-route.v2` JSON plan:
- `mode`: `think` | `ship` | `sweep` | `launch`
- `lane`: `mechanical` | `composition` | `flagship`
- `topology`: `single-reasoner` | `parallel-fanout` | `staged-pipeline` | `gated-release`
- `skills`: up to three exact `SKILL.md` names to load on demand
- `human_gates`: Doctrine 0 flags (`money`, `credentials`, `dns`, `external-send`, `frank-paths`, `destructive`)
- `workflow_script`: `workflows/antigravity/si_brief.py`, `si_pr_drain.py`, `si_ship.py`, or `null`

### 2. Enforce Doctrine 0 fail-closed
If `human_gates` is non-empty, build and verify everything up to the human boundary (draft PR, ZIPs, SHA-256 receipts, gate notes), then stop and present exact 1-click actions for Frank. Never execute spend, checkout changes, DNS cuts, credential edits, or external sends autonomously.

### 3. Progressive disclosure (max three skills)
Read only the `SKILL.md` files listed in `plan.skills` before acting. Never load dozens of cold skills into Turn-0 context.

### 4. Execute natively in your active harness
Use the same `plan.specialists`, `plan.verification_gates`, and `plan.boulder_exit_criteria` across all three harnesses:

| Mode / Topology | Antigravity | Claude Code | Codex |
|---|---|---|---|
| **`think` (`single-reasoner`)** | Ground in `TRUTH.md` / repo files; answer directly | Ground in `TRUTH.md`; answer directly | Ground in `TRUTH.md`; answer directly |
| **`sweep` (`parallel-fanout`)** | Run `run_workflow` with `si_brief.py` or `si_pr_drain.py` | Spawn parallel `Agent` workers per PR/domain; aggregate JSON verdicts | Spawn parallel read-only subagents (`spawn_agent` / `codex exec`); aggregate verdicts |
| **`ship` (`staged-pipeline`)** | Run `run_workflow` `si_ship.py` or `define_subagent`/`invoke_subagent` (`branch` isolation, max two repair rounds) | Plan (`architect`) -> `Agent` with `isolation: "worktree"` (`builder`) -> `visual-qa` + `gate-reviewer` (max two repair rounds) | Plan -> isolated git worktree build + tests -> independent verification (max two repair rounds) |
| **`launch` (`gated-release`)** | Full G0-G4 + `gstack-cso` + `gstack-qa`, stop before G5 | Same G0-G4 + `gstack-cso` + `gstack-qa`, stop before G5 | Same G0-G4 + `gstack-cso` + `gstack-qa`, stop before G5 |

## Universal 3-Hook & 5-Loop Standard
- **Three core hooks only:** `PreToolUse` (quarantine, Phone Link, secret-guard, lane guard), `PostToolUse` (fast anti-slop / syntax check), and `Stop` (zero-PII receipt row to `~/.starlight/receipts/harness-receipts.jsonl`).
- **Five canonical bounded loops:** validate anytime via `node bin/starlight-queen.mjs loops check`.
- **Cross-provider integrity (`maker != checker`):** never sign or self-merge a PR authored by your own harness/provider.
