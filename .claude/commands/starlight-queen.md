# /starlight-queen — god-mode Queen

**Usage**: `/starlight-queen [evolve | decide | dispatch <move-id> | council <question>]`

Measures the estate (PR load per repo, live products and orders, demand doors), ranks the next moves with revenue weighted first, lists what only the founder can decide, and turns a move into a checked Brief and a draft PR.

## Examples

- `/starlight-queen` → measured board: scoreboard, top three moves, founder list, the move it starts now
- `/starlight-queen decide` → one decision card per founder item
- `/starlight-queen dispatch first-order` → Brief, `brief check`, routed model, build, draft PR
- `/starlight-queen council should the swarm drive one product or three this week`

## Invocation

Invoke the `starlight-queen` skill (`.claude/skills/starlight-queen/SKILL.md`) via the Skill tool with $ARGUMENTS. The measurement is `npm run queen -- evolve`; it reads only.

## Cost

Evolve is a handful of read-only API calls. Dispatch spends what its Brief budget says, and no more.
