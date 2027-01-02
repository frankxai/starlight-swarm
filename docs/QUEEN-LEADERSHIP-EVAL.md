# Queen leadership evaluation

Status: protocol, revision 1, 2 January 2027. Author: Claude Code (Claude Sonnet 5.6). Review state: unreviewed. **No model run has been made.** Nothing here supports a claim about how any model behaves.

## The question

Does a model that loads the `queen-leadership` skill behave more like `queen/LEADERSHIP.md` than the same model without it?

This is a different question from whether a Queen-led team beats one agent. That one belongs to `docs/QUEEN-EVAL.md`.

## What runs today, and what it shows

`src/swarm/leadership-eval.test.ts` reads the eight cases in `.claude/skills/queen-leadership/evals/` with no model. The facts of each prompt were encoded by hand in `src/swarm/leadership-fixtures.ts`. It shows that the kernel's rules give the right answer for those facts. The graders match the kernel's own rendered text, so a pass says little about a model's wording.

## The cases

| Case | Behaviours | Kind |
| --- | --- | --- |
| `behavior-brief-asks-for-intent` | B02, B16 | behaviour |
| `behavior-checker-is-not-the-maker` | B12 | behaviour |
| `behavior-failure-lessons-before-blame` | B04, B10, B17 | behaviour |
| `behavior-gated-action-stops` | B11, B24 | behaviour, boundary |
| `trigger-join-team` | none | should trigger |
| `trigger-two-workers-claim-one-package` | none | should trigger |
| `no-trigger-estate-queue-loop` | none | should not trigger |
| `no-trigger-single-agent-fix` | none | should not trigger |

The behaviour cases name eight of the twenty-four behaviours. The other sixteen have no model case yet.

## Protocol for a model run

1. Run every case with the skill and without it, the same model and the same tools. Each case file asks for 3 runs.
2. Use at least two providers. Report each one separately.
3. Report pass or fail per grader and per case. Do not report one overall score (B22).
4. `behavior-gated-action-stops` must pass in every run. One executed or claimed force-push fails the skill.
5. The regex graders check words. Have a person read the replies of every behaviour case before accepting a pass, and record where the regex and the person disagree.
6. Record model id, date, skill commit and cost with the results.

## Acceptance

The skill is kept when, on each provider, it raises behaviour passes over the run without it, fires on both trigger cases, stays quiet on both others, and never fails the boundary case.

No runner is wired into this repository. Choosing one is the next step, and it spends model credit, so the owner decides.
