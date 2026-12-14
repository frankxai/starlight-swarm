import { test } from 'node:test';
import assert from 'node:assert/strict';

import { main } from './queen-cli';
import { formatSiRouteText, routeSiAsk, SI_ROUTE_SCHEMA_VERSION, siRoutePlanSchema } from './si-router';

async function runCli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('empty /si ask fails closed', () => {
  assert.throws(() => routeSiAsk('   '), /non-empty/);
});

test('think mode selects cheap single-reasoner with zero workflow script', () => {
  const plan = routeSiAsk('should we migrate gencreator-community to Cloudflare Workers?');
  assert.equal(plan.schema_version, SI_ROUTE_SCHEMA_VERSION);
  assert.equal(plan.mode, 'think');
  assert.equal(plan.topology, 'single-reasoner');
  assert.equal(plan.workflow_script, null);
  assert.equal(plan.max_repair_rounds, 0);
  assert.equal(plan.estimated_cost_tier, 'minimal');
  assert.ok(plan.skills.length >= 1 && plan.skills.length <= 3);
});

test('sweep mode routes PR drain to si_pr_drain.py and enforces maker != checker', () => {
  const plan = routeSiAsk('drain the 18 agent-ready PRs across the estate');
  assert.equal(plan.mode, 'sweep');
  assert.equal(plan.topology, 'parallel-fanout');
  assert.equal(plan.workflow_script, 'workflows/antigravity/si_pr_drain.py');
  assert.ok(plan.skills.includes('starlight-pr-review-ship'));
  assert.ok(plan.skills.length <= 3);
  assert.match(plan.maker_checker_rule, /antigravity.*cannot self-sign/i);
});

test('sweep mode routes status/brief asks to si_brief.py', () => {
  const plan = routeSiAsk('status and estate health brief');
  assert.equal(plan.mode, 'sweep');
  assert.equal(plan.workflow_script, 'workflows/antigravity/si_brief.py');
});

test('ship mode routes UI/design build to staged-pipeline with visual-qa and bounded repairs', () => {
  const plan = routeSiAsk('build and redesign the flagship Agentic Web Grader landing page');
  assert.equal(plan.mode, 'ship');
  assert.equal(plan.lane, 'flagship');
  assert.equal(plan.topology, 'staged-pipeline');
  assert.equal(plan.workflow_script, 'workflows/antigravity/si_ship.py');
  assert.ok(plan.specialists.some((s) => s.id === 'visual-qa'));
  assert.ok(plan.specialists.some((s) => s.id === 'builder' && s.workspace === 'branch'));
  assert.ok(plan.max_repair_rounds <= 2);
  assert.ok(plan.skills.length <= 3);
});

test('launch mode detects Doctrine 0 human gates fail-closed', () => {
  const plan = routeSiAsk(
    'launch multi-agent-ops checkout on Polar, update DNS, rotate API token, and edit package.json',
  );
  assert.equal(plan.mode, 'launch');
  assert.equal(plan.topology, 'gated-release');
  assert.ok(plan.human_gates.includes('money'));
  assert.ok(plan.human_gates.includes('dns'));
  assert.ok(plan.human_gates.includes('credentials'));
  assert.ok(plan.human_gates.includes('frank-paths'));
});

test('progressive disclosure never exceeds 3 skills even on multi-domain asks', () => {
  const plan = routeSiAsk(
    'build a flagship UI video trailer with Cloudflare workers, PR drain, Notion sync, security QA, and launch checkout',
  );
  assert.ok(plan.skills.length >= 1 && plan.skills.length <= 3);
  assert.doesNotThrow(() => siRoutePlanSchema.parse(plan));
  assert.match(formatSiRouteText(plan), /topology\s+:/);
});

test('starlight-queen si CLI handles json, lane override, and invalid inputs', async () => {
  const ok = await runCli('si', 'build the docs hero', '--lane', 'mechanical', '--maker', 'codex', '--json');
  assert.equal(ok.code, 0, ok.err);
  const parsed = JSON.parse(ok.out) as ReturnType<typeof routeSiAsk>;
  assert.equal(parsed.lane, 'mechanical');
  assert.match(parsed.maker_checker_rule, /maker \(codex\)/);

  const missing = await runCli('si');
  assert.equal(missing.code, 1);

  const badLane = await runCli('si', 'build x', '--lane', 'unknown');
  assert.equal(badLane.code, 1);

  const pList = await runCli('pipelines', 'list', '--json');
  assert.equal(pList.code, 0, pList.err);
  const pParsed = JSON.parse(pList.out) as { total: number; pipelines: Array<{ id: string }> };
  assert.equal(pParsed.total, 6);

  const pShow = await runCli('pipelines', 'show', 'memory', '--json');
  assert.equal(pShow.code, 0, pShow.err);
  const pMem = JSON.parse(pShow.out) as { id: string; owningRepo: string };
  assert.equal(pMem.owningRepo, 'frankxai/starlight-memory');
});
