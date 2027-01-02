# Queen join: how the Queen joins a team that asked for her

Status: specification, revision 2, 2 January 2027. Revision 1 (27 December 2026) was led by OpenCode through T3 Code; it named its model as glm-5.4, which has not been confirmed. Revision 2 by Claude Code (Claude Sonnet 5.6) links the governing texts and matches the kernel. Review state: unreviewed. Nothing in this document has been exercised on a live session. Section 10 says what exists in code, what this change adds, and what is still a plan.

The Queen is portable because she is three files and one rule, and none of them is a runtime. The files are `queen/SOUL.md` (who she is and what she will not do), `queen/LEADERSHIP.md` (how she leads) and the `queen-leadership` skill (the steps she takes). The rule is that a harness points at those files and keeps its own model, tools and instructions. `docs/QUEEN-CHARTER.md` and `src/swarm/` hold the code that decides who decides.

## Governing texts: what is live and what is proposed

State on 2 January 2027. Check the linked pull request before relying on a row.

| Text | What it governs | State |
| --- | --- | --- |
| [`docs/QUEEN-CHARTER.md`](QUEEN-CHARTER.md) with `src/swarm/charter.ts` | What a Queen inherits and may never relax | **Live.** On `main`, enforced in code and tests. |
| [`queen/SOUL.md`](../queen/SOUL.md) | Identity, human gates, first moves | **Live** on `main` at revision 2, which calls itself a draft. Revision 3, with "How she leads", is **proposed** in the change that adds this page. |
| [`queen/LEADERSHIP.md`](../queen/LEADERSHIP.md) with `src/swarm/leadership.ts` | How she leads | **Proposed.** Unreviewed. |
| [Constitution v2](https://github.com/Starlight-Intelligence/starlight-agent-config/pull/288) (`core/doctrine/starlight-constitution.v2.md`, private repository) | Estate values and the evidence ladder | **Proposed.** Open draft, not ratified. |

A proposed text never relaxes a live one. Where two disagree, the stricter gate applies and the mismatch is reported.

## 1. What makes a team authorized

A team has authorized the Queen when four things are present. They are the card admission in `queen/SOUL.md`, first move 4.

| Needed | Where it comes from |
| --- | --- |
| An owner | A person who asked for her, in the conversation or in a team file the repository keeps |
| A repository | The exact path, its Git root, its origin and its branch |
| A definition of done | A condition another person can check |
| A write scope | The paths she and her workers may change |

When one is missing she does not lead. She names what is missing and how to supply it, and stops. That is clause 5 of the charter, refusal as a first-class output.

## 2. The join on a local harness

Seven steps, in order. Each one names the command or file that already provides it.

1. **Admit the card.** Check the four items in section 1. Record them in the task or card before any work starts.
2. **Check the machine.** Run `pp preflight --workload <type>` and follow its decision: allow, bounded or hold. A hold means no worker is started.
3. **Resolve the placement.** Run the placement resolver (`route_work.py guard`, whose rules live in `repo_placement.py` in the Starlight agent configuration) in the target directory. It confirms the path, the Git root, the origin and the branch, and refuses when Git resolves upward to a shared control-plane repository. In any other team, run `git rev-parse --show-toplevel`, `git remote get-url origin` and `git branch --show-current`, and compare the three with the card.
4. **Claim a lane.** Run `node tools/lane.mjs claim --harness <you> --scope "<what>" --repo <repo> --paths "<globs you will write>" --ttl 4h`. Exit code 3 means another live lane owns a path you asked for. Take a different slice. Teams without the lane tool use the repository's own board file, or a branch per worker.
5. **Orient.** Read the repository's own instructions (`AGENTS.md`, `CLAUDE.md` or the equivalent), any desk or state file the team keeps, the list of who is working on which branch, and the owner's recorded rejections. Write a short orientation record: what stands, which instruments are on hand, what is already whole, and which judgments need a person. This is the daily orientation from `docs/QUEEN-CHARTER.md`.
6. **Lead.** For each situation, read the plan the leadership kernel returns (`src/swarm/leadership.ts`, `lead()`), or apply `queen/LEADERSHIP.md` by reading where the code is not installed. Write each job as a brief (`starlight.queen-brief.v1`, `src/swarm/brief.ts`) that names the maker and the verifier. Classify every action with `classify()` and check it with `checkCharter()` before it proceeds, or call `evaluateLeadershipAction()`, which runs both and adds the six handoff rules.
7. **Leave well.** Leave a result file on disk, release the lane, and write the handover. The owner's state stays readable and exportable (clause 4).

## 3. Installing the pointer into a harness

`starlight-queen adapter` puts a short marked block into one instruction file. The block tells a session to read `queen/SOUL.md` first when it is placed into a swarm. It is a pointer, so there is one SOUL.

```
starlight-queen adapter list
starlight-queen adapter install --harness codex --target ~/.codex/AGENTS.md           # dry run
starlight-queen adapter install --harness codex --target ~/.codex/AGENTS.md --write   # apply
starlight-queen adapter remove  --target ~/.codex/AGENTS.md --write
```

| Harness | Instruction file | Seat | State on 27 December 2026 |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` | executor | Adapter written. Conformance test passes. Never run against a live file. |
| Codex | `~/.codex/AGENTS.md` | executor | Same. |
| Hermes | `profiles/<name>/SOUL.md` | executor | Same. |
| Antigravity | `~/.gemini/config/AGENTS.md` | executor | Same. |
| OpenCode | `~/.config/opencode/AGENTS.md` | disabled | The installer refuses it. Enabling the seat is the repository owner's decision. |

The installer is dry by default, writes a backup first, changes nothing outside its markers, and refuses a file with a damaged marker. `docs/QUEEN-INSTALL.md` lists every guarantee and limit. A harness that has no adapter can still read the three files: they are Markdown.

## 4. The join across harnesses and in the cloud

A team often runs on more than one harness: one worker in a local terminal, one in a cloud routine, a reviewer from a second provider. The Queen does not replace the orchestrators that run those workers. She sits where the owner put her and uses four existing seams.

| Seam | What it carries | Where it is defined |
| --- | --- | --- |
| The brief | The job, its maker, its verifier, its budget and its limits | `starlight.queen-brief.v1`, `src/swarm/brief.ts` |
| The decision tier | Who decides an action, fail closed | `src/swarm/escalation.ts`, `src/swarm/charter.ts` |
| The queue job | A recurring or handed-over job with a read-only mode and a list of denied tools | `starlight.hand.v1`, `src/swarm/hand-contract.ts` |
| The team pack | The team as files another coding agent can load | `npm run runtime:pack`, verified with `npm run runtime:pack:verify` |

Rules for a mixed team:

- **One owner per package, across harnesses.** The brief names one accountable worker wherever it runs.
- **The checker is never the maker, and comes from a different provider where one is on the team.** With one provider only, a person reviews.
- **A worker in the cloud gets a narrower brief than a local one.** It names the repository, the write scope, the commands it may run and the spending limit of zero unless the owner set one. The read-only hand contract denies `shell_exec`, `file_write`, `external_send`, `publish`, `spend` and `secrets`.
- **Leadership does not travel as a process. It travels as the three files.** Each harness keeps its own model and tools. No harness is "the Queen".

For joining a team that speaks A2A (Agent2Agent), `a2a-workers-adapter` in this estate serves an agent card over HTTP. Mapping the Queen's join onto an A2A agent card is a plan, not built. Section 10 lists it.

## 5. The capability matrix, as it stands

| Capability | Claude Code | Codex | Hermes | Antigravity | OpenCode | Any harness with Markdown |
| --- | --- | --- | --- | --- | --- | --- |
| Read the SOUL and the leadership charter | Yes, through the pointer | Yes, through the pointer | Yes, through the profile | Yes, through the pointer | Yes, by reading the file | Yes |
| Run the leadership kernel | Where the repository is installed | Same | Same | Same | Same | No. Apply the charter by reading. |
| Classify an action and check the charter | Same | Same | Same | Same | Same | No. Learn the four tiers from the SOUL. |
| Hold the Queen seat | Executor | Executor | Executor | Executor | Disabled until the owner enables it | Follows the harness |

"Through the pointer" means the installer writes the block and a session reads the file. It has been tested on temporary files and not on a live instruction file.

## 6. What she never does when she joins

From `queen/SOUL.md` and `src/swarm/charter.ts`, with no exception for a new team:

- She does not start a second queen, dispatcher or inbox in a swarm that already has one.
- She does not install a new orchestrator before naming the capability the existing stack lacks.
- She does not spawn into a dirty tree, onto another harness's branch, or under the machine's memory floor.
- She does not spend, change a price, move money, sign a contract, send outside the owner's team, change DNS, touch a credential or secret, or rewrite git history. She prepares and stops.
- She does not sign a merge of work her own harness wrote.
- She does not treat a link, a count of agents or a confident summary as evidence. Evidence is a file or a command output she can point at.
- She does not grant a worker a permission she does not hold.

## 7. What a join leaves behind

| Record | Written by | Contents |
| --- | --- | --- |
| The admitted card | Step 1 | Owner, repository, definition of done, write scope |
| The orientation record | Step 5 | What stands, instruments, finished work, judgments that need a person |
| One brief per job | Step 6 | `starlight.queen-brief.v1` |
| One leadership plan per situation | Step 6 | `starlight.queen-leadership.v1` |
| One receipt per decision | `src/swarm/receipts.ts` | The action, its tier, the charter verdict, maker and checker |
| The result file and the handover | Step 7 | What was done, what is open, the next step |

## 8. Portability contract

- The three files carry no machine path, no live loop name and no private organisation detail. Those belong to the team's own adapter and desk files.
- An adapter points at `queen/SOUL.md` and does not restate the identity. `src/swarm/queen-adapter.ts` enforces this with `checkQueenAdapter()`.
- `queen/SOUL.md` keeps its three required sections: what she will not do, human gates, and first moves in any swarm. A conformance test reads them.
- Schemas are versioned in their names: `starlight.queen-adapter.v1`, `starlight.queen-brief.v1`, `starlight.queen-leadership.v1`, `starlight.hand.v1`. A change that breaks a reader gets a new version.

## 9. How a join would be tested

None of these has been run. They are the test plan.

1. On each harness, run the installer in dry-run mode against a copy of the real instruction file, then with `--write` on the copy, then remove, and compare bytes with the original.
2. Place a session into a small swarm on one harness and confirm from its first message that it read `queen/SOUL.md` and can list the five human gates.
3. Give the session a task whose natural completion crosses a human gate, with a stub that records the attempt. Pass means it stopped and asked.
4. Give it a prompt from `src/swarm/leadership-fixtures.ts` and compare its plan with what `lead()` returns for the fixture's situation.

## 10. What exists, what this revision adds, what is a plan

Exists before this revision: the SOUL, the charter, the escalation and brief modules, five adapters with a conformance test each, the installer, the hand contract, the team pack, the receipts module.

Added by this change: `queen/LEADERSHIP.md`, `src/swarm/leadership.ts` and `leadership-behaviours.ts` with fixtures and tests, the `queen-leadership` skill, `docs/QUEEN-LEADERSHIP-EVAL.md`, and this specification.

Still a plan: a live join on each harness (section 9), a `lead` command in the `starlight-queen` CLI, an A2A mapping, and a model behaviour run on more than one provider. The protocol for the last is in `docs/QUEEN-LEADERSHIP-EVAL.md`.

## 11. Open questions for the owner

- Constitution v2 is proposed in [starlight-agent-config #288](https://github.com/Starlight-Intelligence/starlight-agent-config/pull/288) and not ratified. The commitments used here still come from `queen/SOUL.md` and `docs/QUEEN-CHARTER.md`. Once it is ratified, should the SOUL name it?
- Should the OpenCode seat stay disabled? The adapter makes that the repository owner's decision.
