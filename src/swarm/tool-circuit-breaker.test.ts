import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CIRCUIT_BREAKER_SCHEMA_VERSION, ToolCircuitBreaker } from './tool-circuit-breaker';

test('ToolCircuitBreaker transitions closed -> warn at 3 -> open block at 5 and resets on success', () => {
  const breaker = new ToolCircuitBreaker({ warnThreshold: 3, openThreshold: 5, maxHistory: 8 });

  const r1 = breaker.recordFailure('gh', 'frankxai/starlight-swarm#64', 'HTTP 403 forbidden');
  const r2 = breaker.recordFailure('gh', 'frankxai/starlight-swarm#64', 'HTTP 403 forbidden');
  assert.equal(r1.schema_version, CIRCUIT_BREAKER_SCHEMA_VERSION);
  assert.equal(r1.state, 'closed');
  assert.equal(r2.allowed, true);

  const r3 = breaker.recordFailure('gh', 'frankxai/starlight-swarm#64', 'HTTP 403 forbidden');
  assert.equal(r3.state, 'half-open-warn');
  assert.equal(r3.allowed, true);

  breaker.recordFailure('gh', 'frankxai/starlight-swarm#64', 'HTTP 403 forbidden');
  const r5 = breaker.recordFailure('gh', 'frankxai/starlight-swarm#64', 'HTTP 403 forbidden');
  assert.equal(r5.state, 'open');
  assert.equal(r5.allowed, false);
  assert.equal(breaker.canExecute('gh', 'frankxai/starlight-swarm#64').allowed, false);
  assert.equal(breaker.canExecute('gh', 'frankxai/starlight-swarm#64', 'completely different error').allowed, false);

  // Different target remains unaffected
  assert.equal(breaker.canExecute('gh', 'frankxai/starlight-memory#73').allowed, true);

  // Success resets counts for tool + target
  const ok = breaker.recordSuccess('gh', 'frankxai/starlight-swarm#64');
  assert.equal(ok.state, 'closed');
  assert.equal(ok.allowed, true);
  assert.equal(breaker.canExecute('gh', 'frankxai/starlight-swarm#64').allowed, true);
});

test('ToolCircuitBreaker keeps bounded history, bounded key table, and resets streak on different error', () => {
  const breaker = new ToolCircuitBreaker({ warnThreshold: 2, openThreshold: 3, maxHistory: 3, maxKeys: 2 });
  breaker.recordFailure('gh', 't1', 'errA');
  breaker.recordFailure('gh', 't1', 'errA');
  const resetStreak = breaker.recordFailure('gh', 't1', 'errB');
  assert.equal(resetStreak.consecutiveFailures, 1);
  assert.equal(resetStreak.state, 'closed');

  breaker.recordFailure('gh', 't1', 'errB');
  const openEvent = breaker.recordFailure('gh', 't1', 'errB');
  assert.equal(openEvent.state, 'open');
  assert.equal(breaker.canExecute('gh', 't1', 'new error').allowed, false);

  breaker.recordFailure('gh', 't2', 'err1');
  breaker.recordFailure('gh', 't3', 'err2');
  assert.equal(breaker.getTrackedTargetCount(), 2);
  assert.equal(breaker.getHistory().length, 3);
});
