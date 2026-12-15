import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFeedbackLoopStep,
  parseCheckFeedbackComment,
  type SwarmFeedbackPacket,
} from './check-feedback-loop';

const SAMPLE_BLOCK_PACKET: SwarmFeedbackPacket = {
  schema_version: 'starlight.check-feedback.v1',
  repo: 'frankxai/agentic-ops',
  sha: 'abcdef1234567890',
  review_id: 'rev-101',
  author_harness: 'codex',
  conclusion: 'block',
  risk: 'critical',
  changed_lines: 64,
  rejected_unsupported: 0,
  blockers_count: 1,
  panel_models: ['openai/gpt-5-mini', 'deepseek/deepseek-v3.2'],
  findings: [
    {
      severity: 'high',
      path: 'services/cf-checker/src/models.ts',
      line: 185,
      title: 'Missing redirect check',
      source: 'deepseek/deepseek-v3.2',
    },
  ],
  next_action: 'fix_findings',
};

describe('check-feedback-loop', () => {
  it('parses embedded starlight-check-feedback HTML comment payloads fail-closed', () => {
    const comment = `<!-- starlight-review sha:abcdef1 -->\nSummary\n<!-- starlight-check-feedback:v1 ${JSON.stringify(SAMPLE_BLOCK_PACKET)} -->`;
    const parsed = parseCheckFeedbackComment(comment);
    assert.ok(parsed);
    assert.equal(parsed?.review_id, 'rev-101');
    assert.equal(parseCheckFeedbackComment('no marker here'), null);
    assert.equal(parseCheckFeedbackComment('<!-- starlight-check-feedback:v1 {bad-json -->'), null);
  });

  it('dispatches Scion container-sandbox on critical findings and converges cleanly to ready_to_merge', () => {
    const fixStep = computeFeedbackLoopStep({
      feedback: SAMPLE_BLOCK_PACKET,
      round: 1,
      maxRounds: 3,
      openReviewThreads: 1,
      hasFrankPaths: false,
      circuitOpen: false,
    });
    assert.equal(fixStep.action, 'dispatch_isolated_fix');
    if (fixStep.action === 'dispatch_isolated_fix') {
      assert.equal(fixStep.isolation, 'container-sandbox');
      assert.deepEqual(fixStep.targetPaths, ['services/cf-checker/src/models.ts']);
      assert.equal(fixStep.nextRound, 2);
    }

    const mergeStep = computeFeedbackLoopStep({
      feedback: {
        ...SAMPLE_BLOCK_PACKET,
        conclusion: 'pass',
        risk: 'medium',
        findings: [],
        blockers_count: 0,
        next_action: 'ready_to_merge',
      },
      round: 2,
      maxRounds: 3,
      openReviewThreads: 0,
      hasFrankPaths: false,
      circuitOpen: false,
    });
    assert.equal(mergeStep.action, 'ready_to_merge');
  });

  it('halts on open circuit breakers, FRANK_PATHS human gates, and maxRounds saturation', () => {
    const breakerHalt = computeFeedbackLoopStep({
      feedback: SAMPLE_BLOCK_PACKET,
      round: 1,
      maxRounds: 3,
      openReviewThreads: 0,
      hasFrankPaths: false,
      circuitOpen: true,
    });
    assert.equal(breakerHalt.action, 'halt_circuit_open');

    const frankGate = computeFeedbackLoopStep({
      feedback: { ...SAMPLE_BLOCK_PACKET, conclusion: 'pass', next_action: 'ready_to_merge', findings: [], blockers_count: 0 },
      round: 1,
      maxRounds: 3,
      openReviewThreads: 0,
      hasFrankPaths: true,
      circuitOpen: false,
    });
    assert.equal(frankGate.action, 'await_human_gate');

    const boundedStop = computeFeedbackLoopStep({
      feedback: SAMPLE_BLOCK_PACKET,
      round: 3,
      maxRounds: 3,
      openReviewThreads: 0,
      hasFrankPaths: false,
      circuitOpen: false,
    });
    assert.equal(boundedStop.action, 'await_human_gate');
  });
});
