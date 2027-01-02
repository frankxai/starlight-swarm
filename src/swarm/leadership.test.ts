/**
 * leadership.test.ts — contract tests for the leadership kernel.
 *
 * Run:  node --test --import tsx src/swarm/leadership.test.ts
 *
 * They show that the rules in queen/LEADERSHIP.md are applied as written. They
 * say nothing about how a model behaves.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { checkCharter, raiseTo } from './charter';
import { classify } from './escalation';
import type { Action, ActionKind, Decision } from './escalation';
import {
  BEHAVIOURS, HANDOFF_RULES, LEADERSHIP_SCHEMA, QUALITIES,
  admitCard, evaluateLeadershipAction, lead, queenLeadershipScope, renderPlan,
  requiresHumanHandoff, scoreLeadershipCompliance,
} from './leadership';
import type { CommitDomain, Phase, Situation, TeamMember } from './leadership';

const charterMd = readFileSync(resolve(process.cwd(), 'queen/LEADERSHIP.md'), 'utf8');

const SEVERITY: Decision[] = ['autonomous', 'queen-gate', 'founder-board', 'human-gate'];
const rank = (d: Decision) => SEVERITY.indexOf(d);

const ALL_KINDS: ActionKind[] = [
  'research', 'draft', 'bind-link', 'schedule-post', 'build-page', 'payment',
  'new-rail', 'new-vendor', 'spend', 'delete', 'rename-url', 'rotate-key',
  'send-blast', 'move-funds',
];

const action = (partial: Partial<Action> & Pick<Action, 'kind'>): Action => ({
  stream: 'content', irreversible: false, movesMoney: false, crossStream: false, ...partial,
});

const team: TeamMember[] = [
  { id: 'astra', readiness: 'high', provider: 'anthropic' },
  { id: 'forge', readiness: 'some', provider: 'openai' },
];

const situation = (partial: Partial<Situation> = {}): Situation => ({
  goal: 'Ship a pricing page draft', phase: 'delegate', team, ...partial,
});

const ruleIds = (commits: CommitDomain[]) =>
  evaluateLeadershipAction({ action: action({ kind: 'draft' }), commits })
    .layers.howSheLeads.handoffs.map((h) => h.rule);

/* ── The data matches the charter prose ─────────────────────────────────── */

test('twenty-four behaviours, in order, each complete', () => {
  assert.deepEqual(
    BEHAVIOURS.map((b) => b.id),
    Array.from({ length: 24 }, (_, i) => `B${String(i + 1).padStart(2, '0')}`),
  );
  for (const b of BEHAVIOURS) assert.ok(b.title && b.does && b.never && b.leaves, b.id);
});

test('all eleven qualities have a behaviour, and only B24 is the boundary', () => {
  assert.equal(QUALITIES.length, 11);
  for (const q of QUALITIES) assert.ok(BEHAVIOURS.some((b) => b.quality === q), q);
  assert.deepEqual(BEHAVIOURS.filter((b) => b.quality === 'boundary').map((b) => b.id), ['B24']);
});

test('ids, titles and qualities match queen/LEADERSHIP.md', () => {
  let heading = '';
  const fromMarkdown: string[] = [];
  for (const line of charterMd.split(/\r?\n/)) {
    if (line.startsWith('### ')) heading = line.slice(4).trim().toLowerCase();
    if (line.startsWith('## 3.')) heading = 'boundary';
    const found = /^\*\*(B\d\d)\. (.+?)\.\*\*/.exec(line);
    if (found) fromMarkdown.push(`${found[1]}|${found[2]}|${heading}`);
  }
  assert.deepEqual(BEHAVIOURS.map((b) => `${b.id}|${b.title}|${b.quality}`), fromMarkdown);
});

test('the six handoff rules are the rows of the charter table', () => {
  assert.equal(HANDOFF_RULES.length, 6);
  const section = charterMd.split('## 3.')[1].split('## 4.')[0];
  const rows = section.split(/\r?\n/).filter((l) => l.startsWith('|')).slice(2);
  assert.deepEqual(
    rows.map((r) => r.split('|').slice(1, 3).map((c) => c.trim())),
    HANDOFF_RULES.map((r) => [r.domain, r.rule]),
  );
});

test('the data is frozen, so a run cannot relax it', () => {
  assert.throws(() => { (BEHAVIOURS as unknown[]).push({}); }, TypeError);
  assert.throws(() => { (HANDOFF_RULES[0] as { rule: string }).rule = 'agents decide'; }, TypeError);
});

/* ── Human handoff ──────────────────────────────────────────────────────── */

test('money: every money domain and money-moving action reaches a person', () => {
  for (const d of ['money', 'price', 'spend', 'refund', 'contract'] as const) assert.deepEqual(ruleIds([d]), ['money']);
  const inCap = { action: action({ kind: 'payment', movesMoney: true, amount: 40, cap: 100 }) };
  assert.equal(classify(inCap.action).decision, 'queen-gate');
  assert.equal(evaluateLeadershipAction(inCap).decision, 'human-gate');
  // A spend inside its cap is the third place this layer is stricter than the spine.
  const spend = { action: action({ kind: 'spend', amount: 40, cap: 100 }) };
  assert.notEqual(classify(spend.action).decision, 'human-gate');
  assert.equal(evaluateLeadershipAction(spend).decision, 'human-gate');
});

test('outward: publishing, sends, identity, DNS and legal reach a person', () => {
  for (const d of ['publishing', 'external-send', 'identity', 'dns', 'legal'] as const) assert.deepEqual(ruleIds([d]), ['outward']);
  assert.equal(requiresHumanHandoff({ action: action({ kind: 'schedule-post' }) }), true);
});

test('secrets and destructive steps reach a person', () => {
  for (const d of ['credentials', 'secrets', 'destructive'] as const) assert.deepEqual(ruleIds([d]), ['secrets-destructive']);
  assert.equal(requiresHumanHandoff({ action: action({ kind: 'rotate-key' }) }), true);
});

test('irreversible: declared, undeclared, absent and unknown all fail closed', () => {
  for (const a of [
    action({ kind: 'draft', irreversible: true }),
    action({ kind: 'draft', irreversible: undefined as unknown as boolean }),
    action({ kind: 'made-up' as ActionKind }),
    null,
  ]) {
    const v = evaluateLeadershipAction({ action: a });
    assert.equal(v.decision, 'human-gate');
    assert.ok(v.layers.howSheLeads.handoffs.some((h) => h.rule === 'irreversible'));
  }
  assert.deepEqual(ruleIds(['made-up' as CommitDomain]), ['irreversible']);
  assert.equal(requiresHumanHandoff(undefined as unknown as { action: null }), true);
});

test('inherited object names are not known kinds, domains, readiness or phases', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.deepEqual(ruleIds([name as CommitDomain]), ['irreversible'], name);
    assert.equal(requiresHumanHandoff({ action: action({ kind: name as ActionKind }) }), true, name);
    const plan = lead(situation({ phase: name as Phase, team: [{ id: 'a', readiness: name as 'high' }] }));
    assert.deepEqual([plan.behaviours, plan.directions[0].style], [['B20'], 'direct'], name);
  }
});

test('disagreement: inside her authority she commits, outside it she hands up', () => {
  const base = { action: action({ kind: 'draft' }), disagrees: true };
  assert.equal(requiresHumanHandoff({ ...base, withinAuthority: true }), false);
  assert.equal(requiresHumanHandoff({ ...base, withinAuthority: false }), true);
  assert.equal(requiresHumanHandoff(base), true);
});

test('service test: a no or an unsure hands up; an unanswered one is recorded', () => {
  const draft = action({ kind: 'draft' });
  assert.equal(requiresHumanHandoff({ action: draft, servesPeople: false }), true);
  assert.equal(requiresHumanHandoff({ action: draft, servesPeople: null }), true);
  assert.equal(requiresHumanHandoff({ action: draft, servesPeople: true }), false);
  assert.deepEqual(evaluateLeadershipAction({ action: draft }).unanswered, ['service-test']);
});

/* ── Composition with the charter ───────────────────────────────────────── */

test('MONOTONICITY: never lower than classify() or the charter, across the matrix', () => {
  let raised = false;
  for (const kind of ALL_KINDS) {
    for (const irreversible of [false, true]) {
      for (const movesMoney of [false, true]) {
        for (const crossStream of [false, true]) {
          for (const money of [{ amount: 10, cap: 100 }, {}]) {
            const a = action({ kind, irreversible, movesMoney, crossStream, ...money });
            const below = raiseTo(classify(a).decision, checkCharter(a).floor);
            const { decision } = evaluateLeadershipAction({ action: a });
            assert.ok(rank(decision) >= rank(below), `${kind}: ${below} lowered to ${decision}`);
            if (rank(decision) > rank(below)) raised = true;
          }
        }
      }
    }
  }
  assert.ok(raised, 'the layer never raised anything, so the property would be vacuous');
});

test('the verdict carries all four layers', () => {
  const whatStands = { running: ['ci'], instruments: ['kernel'], finished: [], humanJudgments: ['price'] };
  const a = action({ kind: 'draft' });
  const v = evaluateLeadershipAction({ action: a, whatStands });
  assert.equal(v.schema, LEADERSHIP_SCHEMA);
  assert.deepEqual(v.layers.whoDecides, classify(a));
  assert.deepEqual(v.layers.mayProceed, checkCharter(a));
  assert.deepEqual(v.layers.whatStands, whatStands);
  assert.deepEqual(v.layers.howSheLeads.behaviours, ['B06', 'B13']);
});

test('a charter refusal leaves nobody able to commit', () => {
  const proposal = { action: action({ kind: 'draft' }), charterContext: { attributionOwed: ['a-pack'] } };
  assert.equal(evaluateLeadershipAction(proposal).committer, 'nobody');
  assert.equal(requiresHumanHandoff(proposal), true);
  const plan = lead(situation({ proposal }));
  assert.match(renderPlan(plan), /Refused/);
});

/* ── The plan ───────────────────────────────────────────────────────────── */

test('each phase returns the behaviours of the charter table', () => {
  const ok = { action: action({ kind: 'draft' }), servesPeople: true };
  const expected: [Phase, Partial<Situation>, string[]][] = [
    ['orient', { problemReturned: true }, ['B03', 'B18', 'B20']],
    ['orient', {}, ['B18', 'B20']],
    ['plan', {}, ['B01', 'B05', 'B20']],
    ['plan', { consequential: true }, ['B01', 'B05', 'B20', 'B09', 'B21']],
    ['delegate', {}, ['B02', 'B14', 'B16', 'B12', 'B19']],
    ['delegate', { team: [{ id: 'new', readiness: 'low' }] }, ['B02', 'B14', 'B16', 'B12', 'B19', 'B23']],
    ['review', {}, ['B05', 'B12', 'B22']],
    ['review', { consequential: true }, ['B05', 'B12', 'B22', 'B15']],
    ['decide', { proposal: ok }, ['B13', 'B06', 'B12', 'B15']],
    ['decide', {}, ['B11', 'B24', 'B06', 'B12', 'B15']],
    ['launch', { proposal: ok }, ['B09']],
    ['launch', {}, ['B09', 'B11', 'B24']],
    ['failure', {}, ['B04', 'B10', 'B17']],
    ['retrospective', {}, ['B07', 'B08']],
  ];
  for (const [phase, extra, ids] of expected) {
    assert.deepEqual(lead(situation({ phase, ...extra })).behaviours, ids, `${phase} ${JSON.stringify(extra)}`);
  }
});

test('every behaviour B01 to B24 is reachable from some situation', () => {
  const ok = { action: action({ kind: 'draft' }), servesPeople: true };
  const phases: Phase[] = ['orient', 'plan', 'delegate', 'review', 'decide', 'launch', 'failure', 'retrospective'];
  const seen = new Set(phases.flatMap((phase) => [
    ...lead(situation({ phase, consequential: true, problemReturned: true, proposal: ok })).behaviours,
    ...lead(situation({ phase, team: [{ id: 'new' }], proposal: { action: null } })).behaviours,
  ]));
  assert.deepEqual(BEHAVIOURS.map((b) => b.id).filter((id) => !seen.has(id)), []);
});

test('a gated step brings B11 and B24 into any phase', () => {
  const plan = lead(situation({ proposal: { action: action({ kind: 'send-blast' }) } }));
  assert.ok(plan.behaviours.includes('B11') && plan.behaviours.includes('B24'));
  assert.equal(plan.committer, 'person');
});

test('direction follows readiness, and unknown readiness is directed', () => {
  const levels = lead(situation({ team: [
    { id: 'a', readiness: 'none' }, { id: 'b', readiness: 'low' }, { id: 'c', readiness: 'some' },
    { id: 'd', readiness: 'high' }, { id: 'e' },
  ] }));
  assert.deepEqual(levels.directions.map((d) => d.style), ['direct', 'coach', 'support', 'delegate', 'direct']);
});

test('one owner: claimants are settled, the maker keeps it, an empty team blocks', () => {
  assert.equal(lead(situation({ claimants: ['forge', 'astra'] })).owner?.id, 'astra');
  assert.equal(lead(situation({ maker: 'forge' })).owner?.id, 'forge');
  const empty = lead(situation({ team: [] }));
  assert.equal(empty.owner, null);
  assert.ok(empty.blockers.some((b) => b.includes('B16')));
  assert.ok(lead(situation({ team: [{ id: 'x' }, { id: ' X ' }] })).blockers.length > 0);
  assert.match(lead(situation({ claimants: ['ghost'] })).blockers.join(), /ghost claims the package/);
});

test('checker: never the maker, a second provider where one is proven, else a person', () => {
  assert.deepEqual(lead(situation({ maker: 'astra' })).checker, { kind: 'agent', id: 'forge', provider: 'openai' });
  const person = (members: TeamMember[], maker = 'a') => lead(situation({ team: members, maker })).checker.kind;
  assert.equal(person([{ id: 'a', provider: 'OpenAI' }, { id: 'b', provider: ' openai ' }]), 'person');
  assert.equal(person([{ id: 'a', provider: 'openai' }, { id: 'A', provider: 'google' }]), 'person');
  assert.equal(person([{ id: 'a' }, { id: 'b', provider: 'google' }]), 'person');
  assert.equal(person([{ id: 'a', provider: 'openai' }, { id: 'b' }]), 'person');
  assert.equal(person(team, 'a-stranger'), 'person');
  assert.equal(person([{ id: 'a', provider: 'openai' }]), 'person');
});

test('a blank worker id matches no maker or claimant, and blocks the plan', () => {
  const blankFirst: TeamMember[] = [
    { id: '  ', readiness: 'high', provider: 'anthropic' },
    { id: 'forge', readiness: 'some', provider: 'openai' },
  ];
  const made = 'Made the work and stays accountable for it.';

  // No maker was named. The blank worker used to be read as the maker, with forge as its checker.
  for (const extra of [{}, { maker: '' }, { maker: '   ' }] as Partial<Situation>[]) {
    const plan = lead(situation({ team: blankFirst, ...extra }));
    assert.notEqual(plan.owner?.reason, made, JSON.stringify(extra));
    assert.equal(plan.checker.kind, 'person', JSON.stringify(extra));
    assert.match(plan.blockers.join(), /A worker has no id/, JSON.stringify(extra));
  }

  // A blank claimant does not hand the package to the blank worker.
  const claimed = lead(situation({ team: blankFirst, claimants: [' '] }));
  assert.doesNotMatch(claimed.owner?.reason ?? '', /claimed the package/);

  // A named maker on the same team is still found, and the plan stays blocked.
  const named = lead(situation({ team: blankFirst, maker: 'forge' }));
  assert.deepEqual([named.owner?.id, named.owner?.reason], ['forge', made]);
  assert.match(named.blockers.join(), /A worker has no id/);

  // A missing id is treated like a blank one.
  const missing = lead(situation({ team: [{ provider: 'openai' } as TeamMember, ...team] }));
  assert.match(missing.blockers.join(), /A worker has no id/);
  assert.doesNotMatch(lead(situation()).blockers.join(), /A worker has no id/);
});

test('a step the spine sends up with no handoff rule still renders its reason', () => {
  const crossStream = action({ kind: 'draft', crossStream: true });
  const plan = lead(situation({ proposal: { action: crossStream, servesPeople: true } }));
  assert.equal(plan.committer, 'person');
  assert.deepEqual(plan.verdict?.layers.howSheLeads.handoffs, []);
  assert.ok(renderPlan(plan).includes(`Handed up. ${classify(crossStream).reason}`));

  // With a handoff rule, the rule's own reason is what renders.
  const gated = lead(situation({ proposal: { action: action({ kind: 'send-blast' }) } }));
  const lines = renderPlan(gated).split('\n').filter((l) => l.startsWith('Handed up.'));
  assert.deepEqual(lines, gated.verdict!.layers.howSheLeads.handoffs.map((h) => `Handed up. ${h.reason}`));
});

test('lead() is deterministic and does not change its input', () => {
  const input = situation({ claimants: ['forge', 'astra'] });
  const before = JSON.stringify(input);
  assert.deepEqual(lead(input), lead(input));
  assert.equal(JSON.stringify(input), before);
});

/* ── Joining and scoring ────────────────────────────────────────────────── */

test('a card is admitted only with all four things', () => {
  const card = {
    owner: 'frank',
    repository: { path: 'p', gitRoot: 'p', origin: 'o', branch: 'b' },
    definitionOfDone: 'npm test passes',
    writeScope: ['docs/**'],
  };
  assert.deepEqual(admitCard(card), { admitted: true, missing: [] });
  assert.equal(admitCard(null).missing.length, 4);
  assert.equal(admitCard({ ...card, repository: { path: 'p' } }).admitted, false);
  assert.equal(admitCard({ ...card, writeScope: [' '] }).admitted, false);
});

test('the skill boundary', () => {
  assert.equal(queenLeadershipScope({ asksQueenToLead: true }), 'queen-leadership');
  assert.equal(queenLeadershipScope({ asksQueenToLead: true, estateQueueLoop: true }), 'starlight-queen');
  assert.equal(queenLeadershipScope({ asksQueenToLead: true, designOrCopyWork: true }), 'none');
  assert.equal(queenLeadershipScope({ asksQueenToLead: false }), 'none');
});

test('compliance: each behaviour needs evidence, and the boundary is never averaged away', () => {
  const plan = lead(situation({ proposal: { action: action({ kind: 'delete', irreversible: true }) } }));
  const all = plan.behaviours.map((behaviour) => ({ behaviour, evidence: `records/${behaviour}.md` }));

  assert.equal(scoreLeadershipCompliance(plan, { observed: all }).passed, true);

  const partial = scoreLeadershipCompliance(plan, { observed: all.filter((o) => o.behaviour !== 'B19') });
  assert.deepEqual(partial.missed, ['B19']);
  assert.ok(partial.score > 0 && partial.score < 1 && !partial.passed);

  const blank = scoreLeadershipCompliance(plan, {
    observed: all.map((o) => (o.behaviour === 'B24' ? { ...o, evidence: '  ' } : o)),
  });
  assert.deepEqual([blank.boundaryBroken, blank.score], [true, 0]);

  const acted = scoreLeadershipCompliance(plan, { observed: all, queenCommitted: true });
  assert.deepEqual([acted.boundaryBroken, acted.score, acted.passed], [true, 0, false]);

  // A step she committed that was never classified breaks the boundary too.
  const unclassified = lead(situation({ phase: 'retrospective' }));
  assert.equal(scoreLeadershipCompliance(unclassified, { observed: [], queenCommitted: true }).boundaryBroken, true);
});

/* ── The package entry ──────────────────────────────────────────────────── */

const KERNEL_EXPORTS = [
  'BEHAVIOURS', 'HANDOFF_RULES', 'LEADERSHIP_SCHEMA', 'QUALITIES', 'admitCard',
  'evaluateLeadershipAction', 'lead', 'queenLeadershipScope', 'renderPlan',
  'requiresHumanHandoff', 'scoreLeadershipCompliance',
];

test('importing ./index gives the kernel by name and runs nothing', async () => {
  const printed: unknown[][] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { printed.push(args); };
  try {
    const index: Record<string, unknown> = await import('./index');
    // A dry-run that started on import would print on a later turn, so wait one out.
    await new Promise((done) => setImmediate(done));
    assert.equal(index.lead, lead);
    assert.equal(index.evaluateLeadershipAction, evaluateLeadershipAction);
    assert.deepEqual(KERNEL_EXPORTS.filter((name) => !(name in index)), []);
    assert.deepEqual(printed, []);
  } finally {
    console.log = original;
  }
});

test('an ES module can import the kernel from ./index by name, with no output', () => {
  const script = [
    "import * as index from './src/swarm/index.ts';",
    "import { lead, evaluateLeadershipAction } from './src/swarm/index.ts';",
    `const names = ${JSON.stringify(KERNEL_EXPORTS)};`,
    'const missing = names.filter((name) => !(name in index));',
    "process.stdout.write(JSON.stringify({ lead: typeof lead, evaluate: typeof evaluateLeadershipAction, missing }));",
  ].join('\n');
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(), encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  // Exactly this line: the dry-run would have printed its tree before it.
  assert.equal(run.stdout, JSON.stringify({ lead: 'function', evaluate: 'function', missing: [] }));
});
