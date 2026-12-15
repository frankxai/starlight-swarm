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
  it('routes cloud-safe workloads to Cloudflare edge, Durable Objects, Sandboxes, and Nous free tier when host RAM is tight', () => {
    const triage = selectExecutionTopology(
      { scope: 'triage', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(triage.ok, true);
    assert.equal(triage.schema_version, TOPOLOGY_ROUTE_SCHEMA_VERSION);
    assert.equal(triage.targetRuntime, 'cloudflare-clef-edge');
    assert.equal(triage.maxConcurrentLocalWorkers, 0);

    const daemon = selectExecutionTopology(
      { scope: 'edge-daemon', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsStatefulLoop: true },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(daemon.targetRuntime, 'cloudflare-agents-do');
    assert.equal(daemon.executionShape, 'edge-autonomous-loop');

    const sandbox = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsContainerSandbox: true },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(sandbox.targetRuntime, 'cloudflare-sandbox-codemode');

    const ciFallback = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsContainerSandbox: true },
      { ...CONSTRAINED_YOGABOOK_ENV, cloudflareSandboxEnabled: false },
    );
    assert.equal(ciFallback.targetRuntime, 'github-actions-free');

    const research = selectExecutionTopology(
      { scope: 'research', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false, needsLiveDocs: true },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(research.targetRuntime, 'nous-portal-free');
    assert.equal(research.useContext7, true);
  });

  it('enforces single-deep-lead serialization at 0.52 GB free and fails closed instead of spawning parallel swarms or leaking private data', () => {
    // Coupled single deep task under 0.52 GB free with 0 active agents runs serialized locally
    const serial = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 1 },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(serial.ok, true);
    assert.equal(serial.executionShape, 'single-deep-lead');
    assert.equal(serial.targetRuntime, 'primary-laptop-serialized');
    assert.equal(serial.maxConcurrentLocalWorkers, 1);

    // Parallel swarm on private-local under 0.52 GB must fail closed (await_ram_relief), never OOM or spill to cloud
    const blockedSwarm = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 3 },
      CONSTRAINED_YOGABOOK_ENV,
    );
    assert.equal(blockedSwarm.ok, false);
    assert.equal(blockedSwarm.targetRuntime, 'await_ram_relief');
    assert.equal(blockedSwarm.maxConcurrentLocalWorkers, 0);

    // Concurrently active local agent under low RAM fails closed cleanly
    const concurrentBlocked = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'private-local', requiresLocalRepoWrite: true },
      { ...CONSTRAINED_YOGABOOK_ENV, activeLocalAgents: 1 },
    );
    assert.equal(concurrentBlocked.ok, false);
    assert.equal(concurrentBlocked.targetRuntime, 'await_ram_relief');

    // Private local overflow spills safely to secondary laptop C940 when online with >= 6 GB free RAM
    const spilled = selectExecutionTopology(
      { scope: 'architecture', confidentiality: 'private-local', requiresLocalRepoWrite: true, independentSubtasks: 3 },
      { ...CONSTRAINED_YOGABOOK_ENV, secondaryLaptopOnline: true, secondaryFreeRamGb: 10.5 },
    );
    assert.equal(spilled.ok, true);
    assert.equal(spilled.targetRuntime, 'secondary-laptop-c940');
    assert.equal(spilled.maxConcurrentLocalWorkers, 0);
  });

  it('admits bounded parallel local swarms only above RAM floor and selects Composio vs Code Mode vs Starlight Tool Plane', () => {
    const plenty = {
      ...CONSTRAINED_YOGABOOK_ENV,
      localFreeRamGb: LOCAL_RAM_FLOOR_GB + 6,
    };

    const saasSwarm = selectExecutionTopology(
      {
        scope: 'coding',
        confidentiality: 'private-local',
        requiresLocalRepoWrite: true,
        independentSubtasks: 3,
        externalSaasToolsCount: 5,
        estimatedRamGb: 2.0,
      },
      plenty,
    );
    assert.equal(saasSwarm.ok, true);
    assert.equal(saasSwarm.executionShape, 'bounded-parallel-swarm');
    assert.equal(saasSwarm.targetRuntime, 'primary-laptop-local');
    assert.equal(saasSwarm.mcpTransport, 'composio-tool-router');
    assert.ok(saasSwarm.maxConcurrentLocalWorkers >= 2 && saasSwarm.maxConcurrentLocalWorkers <= 3);

    const codeModeRoute = selectExecutionTopology(
      {
        scope: 'api-automation',
        confidentiality: 'cloud-safe',
        requiresLocalRepoWrite: false,
        apiSchemaCount: 4,
      },
      plenty,
    );
    assert.equal(codeModeRoute.mcpTransport, 'cloudflare-codemode');

    const defaultPlane = selectExecutionTopology(
      {
        scope: 'architecture',
        confidentiality: 'private-local',
        requiresLocalRepoWrite: true,
        needsLiveDocs: true,
      },
      plenty,
    );
    assert.equal(defaultPlane.mcpTransport, 'starlight-tool-plane-context7');
    assert.equal(defaultPlane.useContext7, true);
  });

  it('fails closed on NaN or negative local RAM telemetry and supports secondary Hermes overflow', () => {
    const badTelemetry = selectExecutionTopology(
      { scope: 'coding', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false },
      { ...CONSTRAINED_YOGABOOK_ENV, localFreeRamGb: Number.NaN },
    );
    assert.equal(badTelemetry.ok, false);
    assert.equal(badTelemetry.targetRuntime, 'await_ram_relief');

    const hermesOverflow = selectExecutionTopology(
      { scope: 'research', confidentiality: 'cloud-safe', requiresLocalRepoWrite: false },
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
