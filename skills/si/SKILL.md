---
name: si
description: >-
  One-front-door Starlight Intelligence v2 router (/si <ask>). Deterministically
  classifies any request into mode (think, ship, sweep, launch), lane, progressive
  skills (max three), Doctrine 0 human gates, and typed run_workflow Python engines
  with bounded retries and maker-not-checker verification.
metadata:
  version: 2.0.0
  domain: orchestration
  adapter: antigravity
---

# /si — Starlight Frontier Router (v2)

One front door for the entire Starlight Intelligence estate. You pass plain language after `/si`; this skill deterministically selects the right topology, progressive skills (capped at three), specialist roles, and verification gates.

## Protocol

### 1. Route deterministically first
Run the kernel router on the user's ask:

```powershell
node C:/Users/frank/starlight/repos/starlight-swarm/bin/starlight-queen.mjs si "<ask>" --json
```

(If `si` is not yet merged on `starlight-swarm/main`, fall back to `C:/Users/frank/starlight/worktrees/starlight-swarm-si-v2/bin/starlight-queen.mjs`.)

Parse the returned `starlight.si-route.v2` JSON plan:
- `mode`: `think` | `ship` | `sweep` | `launch`
- `lane`: `mechanical` | `composition` | `flagship`
- `topology`: `single-reasoner` | `parallel-fanout` | `staged-pipeline` | `gated-release`
- `skills`: up to three exact `SKILL.md` names to load on demand (never dump dozens of skills into context)
- `human_gates`: Doctrine 0 flags (`money`, `credentials`, `dns`, `external-send`, `frank-paths`, `destructive`)
- `workflow_script`: `workflows/antigravity/si_brief.py`, `si_pr_drain.py`, `si_ship.py`, or `null`

### 2. Enforce Doctrine 0 fail-closed
If `human_gates` is non-empty, prepare and verify everything up to the boundary (draft PR, ZIPs, SHA-256 receipts, gate notes), then stop and present exact 1-click actions for Frank. Never execute spend, checkout changes, DNS cuts, credential mutations, or external sends autonomously.

### 3. Progressive disclosure (max three skills)
Read only the `SKILL.md` files named in `plan.skills` before acting. Keep Turn-0 context lean.

### 4. Dispatch by topology
- **`think` (`single-reasoner`):** Ground facts in `TRUTH.md` or local files and answer directly with zero unnecessary swarm cost.
- **`sweep` (`parallel-fanout`):** Execute `run_workflow` with `workflows/antigravity/si_brief.py` (for status/health/cockpit) or `workflows/antigravity/si_pr_drain.py` (for batch exact-SHA PR audits enforcing `maker != checker`).
- **`ship` (`staged-pipeline`):** Execute `run_workflow` with `workflows/antigravity/si_ship.py` (or invoke the listed specialist subagents: `architect` -> isolated `builder` -> `visual-qa` + independent `gate-reviewer`) with at most two bounded repair rounds.
- **`launch` (`gated-release`):** Run full G0-G4 release verification, `gstack-cso` security audit, and `gstack-qa` browser checks, then halt cleanly at the G5 human release gate.

## Non-Negotiables
- Preserve `maker != checker`: never sign or self-merge a PR authored by the active harness/provider.
- Never self-approve a failed test or fabricate counts; report exact file paths, SHAs, and exit codes.
- Keep all repairs strictly bounded (`max_repair_rounds <= 2`)—escalate or re-plan rather than spinning.
