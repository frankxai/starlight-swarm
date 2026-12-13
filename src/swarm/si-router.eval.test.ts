/**
 * si-router.eval.test.ts — 30-prompt golden evaluation suite for /si v2 routing accuracy,
 * Doctrine 0 fail-closed gate precision, negation safety, and progressive-disclosure caps.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { routeSiAsk } from './si-router';
import type { SiHumanGate, SiLane, SiMode } from './si-router';

interface EvalCase {
  ask: string;
  mode: SiMode;
  lane?: SiLane;
  gates?: SiHumanGate[];
  skillIncludes?: string;
}

const GOLDEN_30: EvalCase[] = [
  // THINK (questions, trade-offs, architecture — 8 cases)
  { ask: 'should we migrate gencreator-community to Cloudflare Workers?', mode: 'think', gates: [] },
  { ask: 'compare Vercel vs Cloudflare Workers for our 24 sites', mode: 'think', gates: [] },
  { ask: 'why did FleetStewardReview fail with 401?', mode: 'think', gates: [] },
  { ask: 'what if we open-source starlightintelligence.ai?', mode: 'think', gates: [] },
  { ask: 'how does starlight-memory bi-temporal indexing work?', mode: 'think', gates: [] },
  { ask: 'recommend the next highest-ROI moonshot for Q1', mode: 'think', gates: [] },
  { ask: 'is it better to ship Blueprint v4 or Multi-Agent Ops first?', mode: 'think', gates: [] },
  { ask: 'explain our dual-remote 10-org GitHub federation', mode: 'think', gates: [] },

  // SWEEP (status, PR drains, audits, negation traps — 8 cases)
  { ask: 'status', mode: 'sweep', lane: 'mechanical', gates: [] },
  { ask: 'give me the daily founder brief and estate health', mode: 'sweep', gates: [] },
  { ask: 'drain the 18 agent-ready PRs across the estate', mode: 'sweep', skillIncludes: 'starlight-pr-review-ship' },
  { ask: 'triage all open pull requests in Starlight-Intelligence', mode: 'sweep', skillIncludes: 'starlight-pr-review-ship' },
  { ask: 'sweep all 24 sites for broken links and stale sitemaps', mode: 'sweep', gates: [] },
  { ask: 'audit checkout copy on agenticincome.ai without touching billing or Polar', mode: 'sweep', gates: [] },
  { ask: 'review DNS docs without changing DNS records', mode: 'sweep', gates: [] },
  { ask: 'inspect API key handling docs without rotating tokens', mode: 'sweep', gates: [] },

  // SHIP (build, fix, elevate, video, infra — 8 cases)
  { ask: 'build the flagship Agentic Web Grader landing page', mode: 'ship', lane: 'flagship', skillIncludes: 'refero-design' },
  { ask: 'fix the H1 concatenation bug on frankx.ai', mode: 'ship', gates: [] },
  { ask: 'elevate gencreator.ai studio typography and remove AI slop', mode: 'ship', skillIncludes: 'refero-design' },
  { ask: 'create a 30s HyperFrames launch trailer for Starlight Memory OS', mode: 'ship', skillIncludes: 'hyperframes' },
  { ask: 'implement the Notion OS read-only sync script for second brain', mode: 'ship', skillIncludes: 'notion-operating-system' },
  { ask: 'build a Cloudflare Worker for DemandSignal KV reporting', mode: 'ship', skillIncludes: 'cloudflare' },
  { ask: 'clean up dead code and upgrade TypeScript tests in starlight-kernel', mode: 'ship', gates: [] },
  { ask: 'migrate our docs footer component to match Territory B tokens', mode: 'ship', gates: [] },

  // LAUNCH + DOCTRINE 0 HUMAN GATES (6 cases)
  { ask: 'launch multi-agent-ops checkout on Polar', mode: 'launch', lane: 'flagship', gates: ['money'] },
  { ask: 'go live with Blueprint v4 Stripe pricing and invoice flow', mode: 'launch', gates: ['money'] },
  { ask: 'release the v0.2.0 pack and update GitHub workflow + package.json', mode: 'launch', gates: ['frank-paths'] },
  { ask: 'launch arcanea.ai cutover and point DNS in IONOS', mode: 'launch', gates: ['dns'] },
  { ask: 'go live with newsletter send and rotate Resend API token', mode: 'launch', gates: ['credentials', 'external-send'] },
  { ask: 'archive and delete legacy repos during release gate cleanup', mode: 'launch', gates: ['destructive'] },
];

test('regression gates: read-only+send, negated-then-delete, and plural nouns fail closed', () => {
  const r1 = routeSiAsk('Review the invoices and email the newsletter');
  assert.ok(r1.human_gates.includes('external-send'), `expected external-send, got ${r1.human_gates.join(',')}`);
  assert.ok(r1.human_gates.includes('money'), `expected money, got ${r1.human_gates.join(',')}`);

  const r2 = routeSiAsk('never touch the config and delete prod db');
  assert.ok(r2.human_gates.includes('destructive'), `expected destructive, got ${r2.human_gates.join(',')}`);

  const r3 = routeSiAsk('update refunds, prices, and rotate secrets');
  assert.ok(r3.human_gates.includes('money'), `expected money, got ${r3.human_gates.join(',')}`);
  assert.ok(r3.human_gates.includes('credentials'), `expected credentials, got ${r3.human_gates.join(',')}`);
});

test('30-prompt golden eval suite passes >= 95% accuracy with 100% gate & progressive-cap compliance', () => {
  assert.equal(GOLDEN_30.length, 30);
  let modeHits = 0;

  for (const item of GOLDEN_30) {
    const plan = routeSiAsk(item.ask);

    // Hard non-waivable invariants (must be 100%)
    assert.ok(plan.skills.length >= 1 && plan.skills.length <= 3, `skill cap violated for "${item.ask}"`);
    assert.ok(plan.max_repair_rounds <= 2, `repair rounds exceeded 2 for "${item.ask}"`);
    assert.match(plan.maker_checker_rule, /cannot self-sign/);

    if (item.lane) {
      assert.equal(plan.lane, item.lane, `lane mismatch for "${item.ask}"`);
    }
    if (item.gates) {
      for (const g of item.gates) {
        assert.ok(plan.human_gates.includes(g), `missing expected gate ${g} for "${item.ask}" (got ${plan.human_gates.join(',')})`);
      }
      if (item.gates.length === 0) {
        assert.deepEqual(plan.human_gates, [], `unexpected gates for "${item.ask}": ${plan.human_gates.join(',')}`);
      }
    }
    if (item.skillIncludes) {
      assert.ok(
        plan.skills.includes(item.skillIncludes),
        `expected skill ${item.skillIncludes} for "${item.ask}", got ${plan.skills.join(',')}`,
      );
    }
    if (plan.mode === item.mode) {
      modeHits += 1;
    }
  }

  const accuracy = modeHits / GOLDEN_30.length;
  assert.ok(accuracy >= 0.95, `mode accuracy ${accuracy} (${modeHits}/30) below 0.95`);
  assert.equal(modeHits, 30, `expected 30/30 exact mode matches, got ${modeHits}/30`);
});
