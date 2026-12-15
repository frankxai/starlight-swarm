import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCAL_RAM_FLOOR_GB,
  selectExecutionTopology,
  TOPOLOGY_ROUTE_SCHEMA_VERSION,
} from './runtime-topology-router';

const CONSTRAINED_YOGABOOK_ENV = {
  localFreeRamGb: 0.52,
  secondaryLaptopOnline: false,
  secondaryFreeRamGb: 0,
  activeLocalAgents: 0,
  cloudflareWorkersEnabled: true,
  cloudflareSandboxEnabled: true,
  cloudflareCodeModeEnabled: true,
  nousPortalFreeTierAvailable: true,
  composioMcpEnabled: true,
  githubActionsAvailable: true,
};

describe('runtime-topology-router', () => {
  it('routes cloud-safe workloads respecting sandbox/state requirements before triage or Nous overflow', () => {
    const triage = selectExecutionTopology(
      { scope: 'triage', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(triage.ok, true);
    assert.equal(triage.schema_version, TOPOLOGY_ROUTE_SCHEMA_VERSION);
    assert.equal(triage.targetRuntime, 'cloudflare-clef-edge');
    assert.equal(triage.maxConcurrentLocalWorkers, 0);

    // Visual QA that ALSO needs a container sandbox must not drop sandbox to go to Clef edge
    const sandboxedQa = selectExecutionTopology(
      { scope: 'visual-qa', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsContainerSandbox: true },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(sandboxedQa.targetRuntime, 'cloudflare-sandbox-codemode');

    // Container sandbox with both Cloudflare Sandbox & GitHub Actions unavailable must NOT degrade silently to stateless Nous
    const blockedSandbox = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsContainerSandbox: true },
      { ...CONSTRAINED_YOGABOOK_ENV, cloudflareSandboxEnabled: false, githubActionsAvailable: false },
    );
    assert.equal(blockedSandbox.ok, false);
    assert.equal(blockedSandbox.targetRuntime, 'await_ram_relief');

    // Stateful loop with Workers off and no C940 must fail closed rather than dropping state onto Nous free tier
    const blockedStateful = selectExecutionTopology(
      { scope: 'research', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsStatefulLoop: true },
      { ...CONSTRAINED_YOGABOOK_ENV, cloudflareWorkersEnabled: false },
    );
    assert.equal(blockedStateful.ok, false);
    assert.equal(blockedStateful.targetRuntime, 'await_ram_relief');

    const daemon = selectExecutionTopology(
      { scope: 'edge-daemon', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsStatefulLoop: true },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(daemon.targetRuntime, 'cloudflare-agents-do');
    assert.equal(daemon.executionShape, 'edge-autonomous-loop');

    const research = selectExecutionTopology(
      { scope: 'research', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsLiveDocs: true },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(research.targetRuntime, 'nous-portal-free');
    assert.equal(research.useContext7, true);
  });

  it('enforces single-deep-lead serialization, checks estimatedRamGb fit, keeps private-local off cloud MCPs, and fails closed', () => {
    // Lightweight single deep task under 0.52 GB free with 0 active agents runs serialized locally
    const serial = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 1, estimatedRamGb: 0.45 },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(serial.ok, true);
    assert.equal(serial.executionShape, 'single-deep-lead');
    assert.equal(serial.targetRuntime, 'primary-laptop-serialized');
    assert.equal(serial.maxConcurrentLocalWorkers, 1);

    // Heavy local task (estimatedRamGb=8) under 0.52 GB must NOT serialize locally and risk OOM
    const heavyBlocked = selectExecutionTopology(
      { scope: 'architecture', confidentiality: 'private-local', requiresLocalRepoWrite: true, estimatedRamGb: 8.0 },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(heavyBlocked.ok, false);
    assert.equal(heavyBlocked.targetRuntime, 'await_ram_relief');

    // Private-local with externalSaasToolsCount >= 3 or apiSchemaCount >= 3 NEVER routes to cloud Composio or CodeMode
    const privateMcpSafe = selectExecutionTopology(
      { scope: 'api-automation', confidentiality: 'private-local', requiresLocalRepoWrite: true, externalSaasToolsCount: 6, apiSchemaCount: 5 },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: 10 },
    );
    assert.equal(privateMcpSafe.ok, true);
    assert.equal(privateMcpSafe.mcpTransport, 'starlight-tool-plane-context7');

    // Active local agent contention even with ample free RAM waits fail-closed without claiming "below 4.0 GB"
    const contention = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: 10, activeLocalAgents: 1 },
    );
    assert.equal(contention.ok, false);
    assert.equal(contention.targetRuntime, 'await_ram_relief');
    assert.ok(contention.constraints.some((c) => /lock contention/i.test(c)));

    // Parallel swarm on private-local under 0.52 GB must fail closed (await_ram_relief)
    const blockedSwarm = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 3 },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(blockedSwarm.ok, false);
    assert.equal(blockedSwarm.targetRuntime, 'await_ram_relief');

    // Private local overflow spills safely to C940 when free >= 6.0 + estimatedRamGb
    const spilled = selectExecutionTopology(
      { scope: 'architecture', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 3, estimatedRamGb: 2.0 },
      { ...CONSTRAINED_YOGABOOK_ENV, secondaryLaptopOnline: true, secondaryFreeRamGb: 8.5 },
    );
    assert.equal(spilled.ok, true);
    assert.equal(spilled.targetRuntime, 'secondary-laptop-c940');
    assert.equal(spilled.maxConcurrentLocalWorkers, 0);
  });

  it('sizes local parallel swarm workers preserving the 4.0 GB floor and routes Composio vs CodeMode on cloud-safe tasks', () => {
    // At 5.0 GB free and 1.2 GB/task, headroom is only 1.0 GB (< 1.2 GB), so parallel swarm must NOT burn through floor
    const tightForSwarm = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 3, estimatedRamGb: 1.2 },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: 5.0 },
    );
    assert.equal(tightForSwarm.ok, false);
    assert.equal(tightForSwarm.targetRuntime, 'await_ram_relief');

    // At 10.0 GB free and 2.0 GB/task, headroom above 4.0 GB is 6.0 GB -> max 3 concurrent workers
    const plenty = { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: LOCAL_RAM_FLOOR_GB + 6 };
    const sizedSwarm = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 4, estimatedRamGb: 2.0 },
      plenty,
    );
    assert.equal(sizedSwarm.ok, true);
    assert.equal(sizedSwarm.executionShape, 'bounded-parallel-swarm');
    assert.equal(sizedSwarm.targetRuntime, 'primary-laptop-local');
    assert.equal(sizedSwarm.maxConcurrentLocalWorkers, 3);

    const saasCloudRoute = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, externalSaasToolsCount: 5 },
      plenty,
    );
    assert.equal(saasCloudRoute.mcpTransport, 'composio-tool-router');

    const codeModeRoute = selectExecutionTopology(
      { scope: 'api-automation', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, apiSchemaCount: 4 },
      plenty,
    );
    assert.equal(codeModeRoute.mcpTransport, 'cloudflare-codemode');
  });

  it('fails closed on missing, undefined, string, Infinity, negative, or non-integer telemetry without throwing', () => {
    for (const badEnv of [
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: Number.NaN },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: Number.POSITIVE_INFINITY },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: -1 },
      { ...CONSTRAINED_YOGABOOK_ENV, activeLocalAgents: 1.5 },
      { ...CONSTRAINED_YOGABOOK_ENV, activeLocalAgents: -2 },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: undefined },
      'malformed-env',
    ]) {
      const res = selectExecutionTopology({ scope: 'coding', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false }, badEnv);
      assert.equal(res.ok, false);
      assert.equal(res.targetRuntime, 'await_ram_relief');
      assert.equal(res.maxConcurrentLocalWorkers, 0);
    }

    const hermesOverflow = selectExecutionTopology(
      { scope: 'research', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, estimatedRamGb: 1.0 },
      {
        ...CONSTRAINED_YOGABOOK_ENV,
        cloudflareWorkersEnabled: false,
        nousPortalFreeTierAvailable: false,
        secondaryLaptopOnline: true,
        secondaryFreeRamGb: 8.0,
      },
    );
    assert.equal(hermesOverflow.ok, true);
    assert.equal(hermesOverflow.targetRuntime, 'hermes-secondary-node');
  });
});
