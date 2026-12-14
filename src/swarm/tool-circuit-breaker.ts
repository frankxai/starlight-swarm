/**
 * tool-circuit-breaker.ts — Bounded tool-loop guardrail (clean MIT reimplementation).
 *
 * Pattern lineage:
 *   - ruvnet/ruflo (MIT R2): warn after 3, fail-closed block after 5 consecutive identical errors
 *   - EvolvingLMMs-Lab/the-harness (idea only): 0-token local loop fuse before burning frontier tokens
 */

import { z } from 'zod';

export const CIRCUIT_BREAKER_SCHEMA_VERSION = 'starlight.circuit-breaker.v1' as const;

export const breakerStateSchema = z.enum(['closed', 'half-open-warn', 'open']);
export type BreakerState = z.infer<typeof breakerStateSchema>;

export const breakerEventSchema = z
  .object({
    schema_version: z.literal(CIRCUIT_BREAKER_SCHEMA_VERSION),
    signature: z.string().min(1),
    tool: z.string().min(1),
    target: z.string(),
    consecutiveFailures: z.number().int().min(0),
    state: breakerStateSchema,
    allowed: z.boolean(),
    message: z.string().min(1),
  })
  .strict();

export type BreakerEvent = z.infer<typeof breakerEventSchema>;

export interface ToolCircuitBreakerOptions {
  warnThreshold?: number;
  openThreshold?: number;
  maxHistory?: number;
  maxKeys?: number;
}

function normalizeSegment(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 160);
}

export function buildFailureSignature(tool: string, target: string, errorMessage: string): string {
  return `${normalizeSegment(tool)}::${normalizeSegment(target)}::${normalizeSegment(errorMessage)}`;
}

export class ToolCircuitBreaker {
  private readonly warnThreshold: number;
  private readonly openThreshold: number;
  private readonly maxHistory: number;
  private readonly maxKeys: number;
  private readonly targetState = new Map<string, { lastSignature: string; count: number; opened: boolean }>();
  private readonly history: BreakerEvent[] = [];

  constructor(options: ToolCircuitBreakerOptions = {}) {
    this.warnThreshold = options.warnThreshold ?? 3;
    this.openThreshold = options.openThreshold ?? 5;
    this.maxHistory = options.maxHistory ?? 64;
    this.maxKeys = options.maxKeys ?? 128;
    if (this.warnThreshold < 1 || this.openThreshold <= this.warnThreshold) {
      throw new Error('openThreshold must be greater than warnThreshold >= 1');
    }
    if (this.maxHistory < 1 || this.maxKeys < 1) {
      throw new Error('maxHistory and maxKeys must be >= 1');
    }
  }

  private targetKey(tool: string, target: string): string {
    return `${normalizeSegment(tool)}::${normalizeSegment(target)}`;
  }

  private pushHistory(event: BreakerEvent): BreakerEvent {
    const validated = breakerEventSchema.parse(event);
    this.history.push(validated);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    return validated;
  }

  private setBoundedTarget(key: string, entry: { lastSignature: string; count: number; opened: boolean }): void {
    if (this.targetState.has(key)) {
      this.targetState.delete(key);
    } else if (this.targetState.size >= this.maxKeys) {
      const oldestKey = this.targetState.keys().next().value;
      if (oldestKey !== undefined) this.targetState.delete(oldestKey);
    }
    this.targetState.set(key, entry);
  }

  stateFor(tool: string, target: string, errorMessage = ''): BreakerState {
    const entry = this.targetState.get(this.targetKey(tool, target));
    if (!entry) return 'closed';
    if (entry.opened) return 'open';
    if (errorMessage.trim()) {
      const sig = buildFailureSignature(tool, target, errorMessage);
      if (entry.lastSignature !== sig) return 'closed';
    }
    if (entry.count >= this.openThreshold) return 'open';
    if (entry.count >= this.warnThreshold) return 'half-open-warn';
    return 'closed';
  }

  /**
   * Fail-closed: if tool+target is already open under any signature, always deny execution
   * regardless of what errorMessage (or empty string) is supplied.
   */
  canExecute(tool: string, target: string, lastErrorMessage = ''): { allowed: boolean; state: BreakerState } {
    const entry = this.targetState.get(this.targetKey(tool, target));
    if (entry?.opened) {
      return { allowed: false, state: 'open' };
    }
    const state = this.stateFor(tool, target, lastErrorMessage);
    return { allowed: state !== 'open', state };
  }

  recordFailure(tool: string, target: string, errorMessage: string): BreakerEvent {
    const tKey = this.targetKey(tool, target);
    const sig = buildFailureSignature(tool, target, errorMessage);
    const prev = this.targetState.get(tKey);

    // Consecutive invariant: a different error resets consecutive streak unless already latched open.
    const nextCount = prev?.opened
      ? prev.count + 1
      : prev && prev.lastSignature === sig
        ? prev.count + 1
        : 1;
    const opened = Boolean(prev?.opened) || nextCount >= this.openThreshold;

    this.setBoundedTarget(tKey, { lastSignature: sig, count: nextCount, opened });

    let state: BreakerState = 'closed';
    let allowed = true;
    let message = `Failure ${nextCount}/${this.openThreshold} recorded.`;

    if (opened) {
      state = 'open';
      allowed = false;
      message = `CIRCUIT OPEN: blocked after ${nextCount} consecutive identical failures on ${tool} (${target}). Change strategy or human-reset.`;
    } else if (nextCount >= this.warnThreshold) {
      state = 'half-open-warn';
      allowed = true;
      message = `WARNING: ${nextCount}/${this.openThreshold} consecutive identical failures on ${tool} (${target}).`;
    }

    return this.pushHistory({
      schema_version: CIRCUIT_BREAKER_SCHEMA_VERSION,
      signature: sig,
      tool,
      target,
      consecutiveFailures: nextCount,
      state,
      allowed,
      message,
    });
  }

  recordSuccess(tool: string, target: string): BreakerEvent {
    const tKey = this.targetKey(tool, target);
    this.targetState.delete(tKey);
    return this.pushHistory({
      schema_version: CIRCUIT_BREAKER_SCHEMA_VERSION,
      signature: `${tKey}::ok`,
      tool,
      target,
      consecutiveFailures: 0,
      state: 'closed',
      allowed: true,
      message: `Circuit reset cleanly for ${tool} (${target}).`,
    });
  }

  getTrackedTargetCount(): number {
    return this.targetState.size;
  }

  reset(): void {
    this.targetState.clear();
    this.history.length = 0;
  }

  getHistory(): BreakerEvent[] {
    return [...this.history];
  }
}
