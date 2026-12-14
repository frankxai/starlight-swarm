/**
 * tool-circuit-breaker.ts — Bounded tool-loop guardrail (clean MIT reimplementation).
 *
 * Pattern lineage:
 *   - ruvnet/ruflo (MIT R2): warn after 3, fail-closed block after 5 consecutive identical errors
 *   - EvolvingLMMs-Lab/the-harness: 0-token local loop fuse before burning frontier tokens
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
  private readonly failureCounts = new Map<string, number>();
  private readonly history: BreakerEvent[] = [];

  constructor(options: ToolCircuitBreakerOptions = {}) {
    this.warnThreshold = options.warnThreshold ?? 3;
    this.openThreshold = options.openThreshold ?? 5;
    this.maxHistory = options.maxHistory ?? 64;
    if (this.warnThreshold < 1 || this.openThreshold <= this.warnThreshold) {
      throw new Error('openThreshold must be greater than warnThreshold >= 1');
    }
    if (this.maxHistory < 1) {
      throw new Error('maxHistory must be >= 1');
    }
  }

  private pushHistory(event: BreakerEvent): BreakerEvent {
    const validated = breakerEventSchema.parse(event);
    this.history.push(validated);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    return validated;
  }

  stateFor(tool: string, target: string, errorMessage: string): BreakerState {
    const sig = buildFailureSignature(tool, target, errorMessage);
    const count = this.failureCounts.get(sig) ?? 0;
    if (count >= this.openThreshold) return 'open';
    if (count >= this.warnThreshold) return 'half-open-warn';
    return 'closed';
  }

  canExecute(tool: string, target: string, lastErrorMessage = ''): { allowed: boolean; state: BreakerState } {
    if (!lastErrorMessage.trim()) {
      const prefix = `${normalizeSegment(tool)}::${normalizeSegment(target)}::`;
      for (const [sig, count] of this.failureCounts.entries()) {
        if (sig.startsWith(prefix) && count >= this.openThreshold) {
          return { allowed: false, state: 'open' };
        }
      }
      return { allowed: true, state: 'closed' };
    }
    const state = this.stateFor(tool, target, lastErrorMessage);
    return { allowed: state !== 'open', state };
  }

  recordFailure(tool: string, target: string, errorMessage: string): BreakerEvent {
    const sig = buildFailureSignature(tool, target, errorMessage);
    const nextCount = (this.failureCounts.get(sig) ?? 0) + 1;
    this.failureCounts.set(sig, nextCount);

    let state: BreakerState = 'closed';
    let allowed = true;
    let message = `Failure ${nextCount}/${this.openThreshold} recorded.`;

    if (nextCount >= this.openThreshold) {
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
    const prefix = `${normalizeSegment(tool)}::${normalizeSegment(target)}::`;
    for (const sig of [...this.failureCounts.keys()]) {
      if (sig.startsWith(prefix)) {
        this.failureCounts.delete(sig);
      }
    }
    return this.pushHistory({
      schema_version: CIRCUIT_BREAKER_SCHEMA_VERSION,
      signature: `${prefix}ok`,
      tool,
      target,
      consecutiveFailures: 0,
      state: 'closed',
      allowed: true,
      message: `Circuit reset cleanly for ${tool} (${target}).`,
    });
  }

  reset(): void {
    this.failureCounts.clear();
    this.history.length = 0;
  }

  getHistory(): BreakerEvent[] {
    return [...this.history];
  }
}
