import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyPipeline,
  getPipeline,
  listPipelines,
  PIPELINE_SCHEMA_VERSION,
  pipelineSpecSchema,
} from './pipeline-registry';

test('listPipelines exposes all 6 canonical Starlight pipelines and passes Zod strict validation', () => {
  const all = listPipelines();
  assert.equal(all.length, 6);
  const ids = all.map((p) => p.id).sort();
  assert.deepEqual(ids, ['ai-dev', 'content', 'memory', 'skills-workflows', 'software-dev', 'web-design']);

  for (const spec of all) {
    assert.equal(spec.schema_version, PIPELINE_SCHEMA_VERSION);
    assert.ok(spec.canonicalSkills.length >= 1 && spec.canonicalSkills.length <= 3);
    assert.ok(spec.deterministicPrefilters.length >= 2);
    assert.doesNotThrow(() => pipelineSpecSchema.parse(spec));
  }
});

test('classifyPipeline deterministically separates all 6 pipelines plus general fallback', () => {
  assert.equal(classifyPipeline('drain open pull requests and fix TypeScript worker bug'), 'software-dev');
  assert.equal(classifyPipeline('build a 42-case golden dataset eval with promptfoo and tool circuit breaker'), 'ai-dev');
  assert.equal(classifyPipeline('harden starlight-memory write gate with page-level RRF fusion'), 'memory');
  assert.equal(classifyPipeline('audit all SKILL.md files and prune duplicate workflows'), 'skills-workflows');
  assert.equal(classifyPipeline('build webdesign pipeline and typography system for frankx'), 'web-design');
  assert.equal(classifyPipeline('create a HyperFrames trailer and newsletter editorial pass'), 'content');
  assert.equal(classifyPipeline('fix bug in the video player'), 'software-dev');
  assert.equal(classifyPipeline('status'), 'general');
  assert.equal(classifyPipeline('   '), 'general');
});

test('getPipeline returns full spec with non-empty eval command and owning repo', () => {
  const mem = getPipeline('memory');
  assert.equal(mem.owningRepo, 'frankxai/starlight-memory');
  assert.ok(mem.primaryEvalCommand.length > 0);
});
