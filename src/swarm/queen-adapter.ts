import { z } from 'zod';

export const QUEEN_SOUL_PATH = 'queen/SOUL.md';

export const queenAdapterSchema = z
  .object({
    schema_version: z.literal('starlight.queen-adapter.v1'),
    harness: z.enum(['opencode', 'claude-code', 'codex', 'hermes', 'antigravity']),
    soul: z.literal(QUEEN_SOUL_PATH),
    instruction_target: z.string().min(1),
    strategy: z.enum(['markdown-block', 'profile-header']),
    seat: z.enum(['executor', 'disabled']),
    second_queen: z.literal(false),
    capabilities: z.array(z.string().min(1)).min(1),
    limitations: z.array(z.string().min(1)).min(1),
  })
  .strict()
  .refine((a) => a.harness !== 'opencode' || a.seat === 'disabled', {
    message: 'OpenCode must stay disabled as chair; enabling it is the repository owner\'s decision',
    path: ['seat'],
  });

export type QueenAdapter = z.infer<typeof queenAdapterSchema>;

export function parseQueenAdapter(input: unknown): QueenAdapter {
  return queenAdapterSchema.parse(input);
}

const REQUIRED_SOUL_HEADINGS = ['## What she will not do', '## Human gates', '## First moves in any swarm'];
const IDENTITY_RESTATEMENTS = [/\bI am (the )?Starlight Queen\b/i, /^## Who she is$/im];

/** Returns every conformance failure. An empty array means the adapter conforms. */
export function checkQueenAdapter(adapter: QueenAdapter, doc: string, soul: string): string[] {
  const failures: string[] = [];
  for (const heading of REQUIRED_SOUL_HEADINGS) {
    if (!soul.includes(heading)) failures.push(`${QUEEN_SOUL_PATH} is missing "${heading}"`);
  }
  if (!doc.includes(adapter.soul)) failures.push(`adapter doc does not point at ${adapter.soul}`);
  if (!doc.includes(adapter.instruction_target)) {
    failures.push(`adapter doc does not name its instruction target ${adapter.instruction_target}`);
  }
  if (!/^## Limitations$/m.test(doc)) failures.push('adapter doc has no "## Limitations" section');
  for (const pattern of IDENTITY_RESTATEMENTS) {
    if (pattern.test(doc)) failures.push(`adapter doc restates the Queen identity (${pattern})`);
  }
  if (adapter.harness === 'opencode' && adapter.seat !== 'disabled') {
    failures.push('OpenCode must stay disabled as chair; enabling it is the repository owner\'s decision');
  }
  return failures;
}
