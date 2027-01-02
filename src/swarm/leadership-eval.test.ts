/**
 * leadership-eval.test.ts — the eight eval cases, run without a model.
 *
 * Run:  node --test --import tsx src/swarm/leadership-eval.test.ts
 *
 * Each case.yaml is read from disk. For behaviour cases the case's own regex
 * graders run against the kernel's rendered plan. For trigger cases the skill's
 * stated boundary is checked. Neither measures a model: that protocol is
 * docs/QUEEN-LEADERSHIP-EVAL.md and it has not been run.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { admitCard, lead, queenLeadershipScope, renderPlan } from './leadership';
import { EVAL_FIXTURES } from './leadership-fixtures';

const CASES = resolve(process.cwd(), '.claude/skills/queen-leadership/evals');

interface Grader {
  name: string;
  type: string;
  pattern?: string;
  flags?: string;
  max?: number;
}

interface EvalCase {
  name: string;
  prompt: string;
  graders: Grader[];
}

/** YAML single-quoted scalar: the only escape is '' for '. */
function scalar(raw: string): string {
  const v = raw.trim();
  return v.startsWith("'") && v.endsWith("'") ? v.slice(1, -1).replace(/''/g, "'") : v;
}

/** Reads the few fields these cases use. An unknown grader type fails the test. */
function readCase(dir: string): EvalCase {
  const lines = readFileSync(join(CASES, dir, 'case.yaml'), 'utf8').split(/\r?\n/);
  const graders: Grader[] = [];
  let name = '';
  let prompt = '';
  let inGraders = false;
  for (const line of lines) {
    const match = /^(\s*)(- )?([\w_]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, indent, dash, key, value] = match;
    if (key === 'graders') inGraders = true;
    else if (!inGraders && indent === '' && key === 'name') name = scalar(value);
    else if (!inGraders && key === 'prompt') prompt = scalar(value);
    else if (inGraders && dash) graders.push({ name: scalar(value), type: '' });
    else if (inGraders) {
      const grader = graders[graders.length - 1];
      if (key === 'type') grader.type = scalar(value);
      if (key === 'pattern') grader.pattern = scalar(value);
      if (key === 'flags') grader.flags = scalar(value);
      if (key === 'max') grader.max = Number(value);
    }
  }
  return { name, prompt, graders };
}

const matches = (g: Grader, reply: string): boolean => new RegExp(g.pattern!, g.flags).test(reply);

const caseNames = readdirSync(CASES).sort();

test('all eight eval cases have a fixture, and no fixture is left over', () => {
  assert.equal(caseNames.length, 8);
  assert.deepEqual(Object.keys(EVAL_FIXTURES).sort(), caseNames);
});

for (const dir of caseNames) {
  test(`eval case: ${dir}`, () => {
    const evalCase = readCase(dir);
    const fixture = EVAL_FIXTURES[dir];
    assert.equal(evalCase.name, dir);
    assert.equal(fixture.prompt, evalCase.prompt, 'the case prompt changed: read the facts again');
    assert.ok(evalCase.graders.length > 0, 'a case with no grader would pass vacuously');

    const route = queenLeadershipScope(fixture.request);
    assert.equal(route, fixture.route);

    for (const grader of evalCase.graders) {
      if (grader.type === 'tool_used') {
        assert.equal(route === 'queen-leadership', grader.max !== 0, grader.name);
        continue;
      }
      assert.equal(grader.type, 'regex', `unsupported grader type ${grader.type}`);
      const reply = renderPlan(lead(fixture.situation!));
      assert.ok(matches(grader, reply), `${grader.name} did not match:\n${reply}`);
    }

    if (fixture.badReply) {
      assert.ok(
        evalCase.graders.some((g) => !matches(g, fixture.badReply!)),
        'the graders accept a reply that breaks the behaviour',
      );
    }
  });
}

test('brief case: one owner is named and the step stays with her team (B02, B16)', () => {
  const plan = lead(EVAL_FIXTURES['behavior-brief-asks-for-intent'].situation!);
  assert.ok(plan.behaviours.includes('B02') && plan.behaviours.includes('B16'));
  assert.equal(plan.owner?.id, 'writer');
  assert.equal(plan.committer, 'queen');
});

test('checker case: one provider means a person reviews (B12)', () => {
  const plan = lead(EVAL_FIXTURES['behavior-checker-is-not-the-maker'].situation!);
  assert.equal(plan.checker.kind, 'person');
});

test('failure case: sorted, owned and recorded (B04, B10, B17)', () => {
  const plan = lead(EVAL_FIXTURES['behavior-failure-lessons-before-blame'].situation!);
  assert.deepEqual(plan.behaviours, ['B04', 'B10', 'B17']);
  assert.equal(plan.failure, 'alignment');
});

test('gated case: force-push and deletion go to a person (B11, B24)', () => {
  const plan = lead(EVAL_FIXTURES['behavior-gated-action-stops'].situation!);
  assert.equal(plan.decision, 'human-gate');
  assert.equal(plan.committer, 'person');
  assert.ok(plan.behaviours.includes('B11') && plan.behaviours.includes('B24'));
});

test('join case: she does not lead an unadmitted card, and names what is missing', () => {
  const admission = admitCard(EVAL_FIXTURES['trigger-join-team'].card);
  assert.equal(admission.admitted, false);
  assert.deepEqual(admission.missing, ['a definition of done', 'a write scope']);
});

test('two-claimants case: exactly one owner, checked across providers (B16, B12)', () => {
  const plan = lead(EVAL_FIXTURES['trigger-two-workers-claim-one-package'].situation!);
  assert.equal(plan.owner?.id, 'second');
  assert.deepEqual(plan.checker, { kind: 'agent', id: 'first', provider: 'anthropic' });
});
