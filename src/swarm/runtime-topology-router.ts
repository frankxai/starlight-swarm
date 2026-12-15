/**
 * runtime-topology-router.ts — Multi-node & free-tier autonomous runtime allocator (`starlight.topology-route.v1`).
 *
 * Balances real workstation memory ceilings (YogaBook primary laptop + C940 secondary node),
 * free-tier & edge runtimes (Cloudflare Clef Workers AI, Agents SDK + Durable Objects, Sandboxes / Code Mode,
 * Nous Research Portal $0 free tier + MIT Hermes Agent, GitHub Actions), and modern MCP buses
 * (Composio Tool Router vs Cloudflare Code Mode vs Starlight Tool Plane + Context7).
 */
import { z } from 'zod';

export const TOPOLOGY_ROUTE_SCHEMA_VERSION = 'starlight.topology-route.v1' as const;
export const LOCAL_RAM_FLOOR_GB = 4.0;
export const LOCAL_SERIAL_MIN_GB = 0.4;
export const SECONDARY_RAM_FLOOR_GB = 6.0;

export const topologyScopeSchema = z.enum([
  'coding',
  'architecture',
  'research',
  'content',
  'media',
  'visual-qa',
  'triage',
  'edge-daemon',
  'api-automation',
]);
export type TopologyScope = z.infer<typeof topologyScopeSchema>;

export const topologyTaskSchema = z
  .object({
    scope: topologyScopeSchema,
    confidentiality: z.enum(['private-local', 'cloud-safe']).default('private-local'),
    requiresLocalRepoWrite: z.boolean().default(true),
    independentSubtasks: z.number().int().nonnegative().default(1),
    requiresIndependentChecker: z.boolean().default(false),
    needsStatefulLoop: z.boolean().default(false),
    needsContainerSandbox: z.boolean().default(false),
    needsLiveDocs: z.boolean().default(false),
    externalSaasToolsCount: z.number().int().nonnegative().default(0),
    apiSchemaCount: z.number().int().nonnegative().default(0),
    estimatedRamGb: z.number().min(0.1).max(64).default(1.2),
  })
  .strict();
export type TopologyTask = z.input<typeof topologyTaskSchema>;

export const topologyEnvironmentSchema = z
  .object({
    localFreeRamGb: z.custom<number>((v) => typeof v === 'number'),
    secondaryLaptopOnline: z.boolean().default(false),
    secondaryFreeRamGb: z.custom<number>((v) => typeof v === 'number').default(0),
    activeLocalAgents: z.custom<number>((v) => typeof v === 'number').default(0),
    cloudflareWorkersEnabled: z.boolean().default(true),
    cloudflareSandboxEnabled: z.boolean().default(true),
    cloudflareCodeModeEnabled: z.boolean().default(true),
    nousPortalFreeTierAvailable: z.boolean().default(true),
    composioMcpEnabled: z.boolean().default(true),
    githubActionsAvailable: z.boolean().default(true),
  })
  .strict();
export type TopologyEnvironment = z.input<typeof topologyEnvironmentSchema>;

export type ExecutionShape = 'single-deep-lead' | 'bounded-parallel-swarm' | 'edge-autonomous-loop';

export type TargetRuntime =
  | 'primary-laptop-local'
  | 'primary-laptop-serialized'
  | 'secondary-laptop-c940'
  | 'cloudflare-clef-edge'
  | 'cloudflare-agents-do'
  | 'cloudflare-sandbox-codemode'
  | 'nous-portal-free'
  | 'hermes-secondary-node'
  | 'github-actions-free'
  | 'await_ram_relief';

export type McpTransport = 'composio-tool-router' | 'cloudflare-codemode' | 'starlight-tool-plane-context7';

export interface TopologyRouteDecision {
  schema_version: typeof TOPOLOGY_ROUTE_SCHEMA_VERSION;
  ok: boolean;
  executionShape: ExecutionShape;
  targetRuntime: TargetRuntime;
  maxConcurrentLocalWorkers: number;
  mcpTransport: McpTransport;
  useContext7: boolean;
  constraints: string[];
  rationale: string;
}

function isValidNonNegativeFinite(n: number): boolean {
  return Number.isFinite(n) && n >= 0;
}

function pickMcpTransport(
  task: z.infer<typeof topologyTaskSchema>,
  env: z.infer<typeof topologyEnvironmentSchema>,
): McpTransport {
  if (task.externalSaasToolsCount >= 3 && env.composioMcpEnabled) {
    return 'composio-tool-router';
  }
  if ((task.scope === 'api-automation' || task.apiSchemaCount >= 3) && env.cloudflareCodeModeEnabled) {
    return 'cloudflare-codemode';
  }
  return 'starlight-tool-plane-context7';
}

function secondaryHealthy(env: z.infer<typeof topologyEnvironmentSchema>, requiredGb: number): boolean {
  return (
    env.secondaryLaptopOnline &&
    isValidNonNegativeFinite(env.secondaryFreeRamGb) &&
    env.secondaryFreeRamGb >= Math.max(SECONDARY_RAM_FLOOR_GB, requiredGb)
  );
}

export function selectExecutionTopology(
  rawTask: TopologyTask,
  rawEnv: TopologyEnvironment,
): TopologyRouteDecision {
  const task = topologyTaskSchema.parse(rawTask);
  const env = topologyEnvironmentSchema.parse(rawEnv);
  const constraints: string[] = [];

  const executionShape: ExecutionShape =
    task.confidentiality === 'cloud-safe' &&
    !task.requiresLocalRepoWrite &&
    (task.needsStatefulLoop || task.scope === 'edge-daemon' || task.scope === 'visual-qa' || task.scope === 'triage')
      ? 'edge-autonomous-loop'
      : task.independentSubtasks >= 2 || task.requiresIndependentChecker
        ? 'bounded-parallel-swarm'
        : 'single-deep-lead';

  if (
    !isValidNonNegativeFinite(env.localFreeRamGb) ||
    !isValidNonNegativeFinite(env.activeLocalAgents) ||
    !Number.isInteger(env.activeLocalAgents)
  ) {
    constraints.push('Invalid local host telemetry (NaN, negative, or non-integer activeLocalAgents); failing closed.');
    return {
      schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
      ok: false,
      executionShape,
      targetRuntime: 'await_ram_relief',
      maxConcurrentLocalWorkers: 0,
      mcpTransport: 'starlight-tool-plane-context7',
      useContext7: task.needsLiveDocs,
      constraints,
      rationale: 'Refused autonomous placement because local RAM/agent telemetry is invalid.',
    };
  }

  const mcpTransport = pickMcpTransport(task, env);
  const useContext7 = task.needsLiveDocs;
  const fullLocalNeed = Math.max(LOCAL_RAM_FLOOR_GB, task.estimatedRamGb);

  const tryLocalFallback = (prefixReason: string): TopologyRouteDecision => {
    if (env.localFreeRamGb >= fullLocalNeed && env.activeLocalAgents === 0) {
      const workers =
        executionShape === 'bounded-parallel-swarm'
          ? Math.max(1, Math.min(task.independentSubtasks, Math.floor(env.localFreeRamGb / Math.max(1.5, task.estimatedRamGb))))
          : 1;
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape,
        targetRuntime: 'primary-laptop-local',
        maxConcurrentLocalWorkers: workers,
        mcpTransport,
        useContext7,
        constraints,
        rationale: `${prefixReason}Selected primary-laptop-local (${env.localFreeRamGb.toFixed(2)} GB free >= ${fullLocalNeed.toFixed(2)} GB floor).`,
      };
    }

    if (secondaryHealthy(env, task.estimatedRamGb)) {
      constraints.push('Primary workstation below floor or busy; offloading off YogaBook to C940 secondary node.');
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape,
        targetRuntime: 'secondary-laptop-c940',
        maxConcurrentLocalWorkers: 0,
        mcpTransport,
        useContext7,
        constraints,
        rationale: `${prefixReason}Offloaded local-private workload to secondary-laptop-c940 (${env.secondaryFreeRamGb.toFixed(2)} GB free).`,
      };
    }

    if (env.localFreeRamGb >= LOCAL_SERIAL_MIN_GB && env.activeLocalAgents === 0 && executionShape === 'single-deep-lead') {
      constraints.push(`Serialized local execution only (${env.localFreeRamGb.toFixed(2)} GB free < ${LOCAL_RAM_FLOOR_GB.toFixed(1)} GB parallel floor); max 1 process.`);
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape: 'single-deep-lead',
        targetRuntime: 'primary-laptop-serialized',
        maxConcurrentLocalWorkers: 1,
        mcpTransport,
        useContext7,
        constraints,
        rationale: `${prefixReason}Selected primary-laptop-serialized for single deep lead under tight RAM (${env.localFreeRamGb.toFixed(2)} GB free).`,
      };
    }

    if (env.activeLocalAgents > 0) {
      constraints.push(`activeLocalAgents=${env.activeLocalAgents}: concurrent heavy local spawns prohibited below ${LOCAL_RAM_FLOOR_GB.toFixed(1)} GB.`);
    }
    if (executionShape === 'bounded-parallel-swarm') {
      constraints.push(`Parallel swarm blocked at ${env.localFreeRamGb.toFixed(2)} GB free; collapse to single-deep-lead or wait for RAM relief.`);
    }
    if (task.confidentiality === 'private-local') {
      constraints.push('confidentiality=private-local prohibits cloud spill; fail-closed await_ram_relief.');
    }

    return {
      schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
      ok: false,
      executionShape,
      targetRuntime: 'await_ram_relief',
      maxConcurrentLocalWorkers: 0,
      mcpTransport,
      useContext7,
      constraints,
      rationale: `${prefixReason}Failed closed with await_ram_relief (${env.localFreeRamGb.toFixed(2)} GB free, activeLocalAgents=${env.activeLocalAgents}).`,
    };
  };

  if (task.confidentiality === 'private-local' || task.requiresLocalRepoWrite) {
    if (task.confidentiality === 'private-local') {
      constraints.push('Private-local boundary enforced: cloud offload disabled.');
    }
    return tryLocalFallback('');
  }

  // Cloud-safe, zero local repo write: maximize Cloudflare edge/DO/Sandbox + Nous Portal $0 + secondary Hermes
  if (task.scope === 'visual-qa' || task.scope === 'triage') {
    if (env.cloudflareWorkersEnabled) {
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape: 'edge-autonomous-loop',
        targetRuntime: 'cloudflare-clef-edge',
        maxConcurrentLocalWorkers: 0,
        mcpTransport,
        useContext7,
        constraints: [...constraints, 'Zero-RAM local cost: System-One Clef edge execution ($0 output token billing).'],
        rationale: `Routed cloud-safe ${task.scope} directly to cloudflare-clef-edge.`,
      };
    }
    if (env.nousPortalFreeTierAvailable) {
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape: 'edge-autonomous-loop',
        targetRuntime: 'nous-portal-free',
        maxConcurrentLocalWorkers: 0,
        mcpTransport,
        useContext7,
        constraints: [...constraints, 'Overflow onto Nous Research Portal $0 free-tier designated models.'],
        rationale: `Routed cloud-safe ${task.scope} to nous-portal-free while Workers disabled.`,
      };
    }
  }

  if (task.needsContainerSandbox) {
    if (env.cloudflareWorkersEnabled && env.cloudflareSandboxEnabled) {
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape,
        targetRuntime: 'cloudflare-sandbox-codemode',
        maxConcurrentLocalWorkers: 0,
        mcpTransport,
        useContext7,
        constraints: [...constraints, 'Isolated Cloudflare Sandbox / Dynamic Worker container offloads primary workstation RAM.'],
        rationale: 'Routed cloud-safe containerized task to cloudflare-sandbox-codemode.',
      };
    }
    if (env.githubActionsAvailable) {
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape,
        targetRuntime: 'github-actions-free',
        maxConcurrentLocalWorkers: 0,
        mcpTransport,
        useContext7,
        constraints: [...constraints, 'Ephemeral GitHub Actions runner used cleanly in place of unavailable Sandbox.'],
        rationale: 'Routed cloud-safe containerized task to github-actions-free.',
      };
    }
  }

  if (task.needsStatefulLoop || task.scope === 'edge-daemon') {
    if (env.cloudflareWorkersEnabled) {
      return {
        schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
        ok: true,
        executionShape: 'edge-autonomous-loop',
        targetRuntime: 'cloudflare-agents-do',
        maxConcurrentLocalWorkers: 0,
        mcpTransport,
        useContext7,
        constraints: [...constraints, 'Stateful Cloudflare Agents SDK + Durable Objects SQL + Queues daemon; 0 local RAM used.'],
        rationale: 'Routed persistent autonomous loop to cloudflare-agents-do.',
      };
    }
  }

  if (env.nousPortalFreeTierAvailable) {
    return {
      schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
      ok: true,
      executionShape,
      targetRuntime: 'nous-portal-free',
      maxConcurrentLocalWorkers: 0,
      mcpTransport,
      useContext7,
      constraints: [...constraints, 'Zero-dollar Nous Portal designated open models preserve paid OpenAI/Claude quota.'],
      rationale: `Routed cloud-safe ${task.scope} to nous-portal-free.`,
    };
  }

  if (secondaryHealthy(env, task.estimatedRamGb)) {
    return {
      schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
      ok: true,
      executionShape,
      targetRuntime: 'hermes-secondary-node',
      maxConcurrentLocalWorkers: 0,
      mcpTransport,
      useContext7,
      constraints: [...constraints, 'MIT Hermes Agent on C940 secondary node keeps primary laptop RAM untouched.'],
      rationale: `Routed cloud-safe ${task.scope} to hermes-secondary-node (${env.secondaryFreeRamGb.toFixed(2)} GB free).`,
    };
  }

  if (env.githubActionsAvailable) {
    return {
      schema_version: TOPOLOGY_ROUTE_SCHEMA_VERSION,
      ok: true,
      executionShape,
      targetRuntime: 'github-actions-free',
      maxConcurrentLocalWorkers: 0,
      mcpTransport,
      useContext7,
      constraints: [...constraints, 'Ephemeral CI runner fallback with zero workstation RAM impact.'],
      rationale: `Routed cloud-safe ${task.scope} to github-actions-free.`,
    };
  }

  return tryLocalFallback('All cloud/free/secondary routes unavailable; ');
}
