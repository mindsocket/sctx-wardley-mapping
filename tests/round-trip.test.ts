import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PluginContext, SpaceNode } from 'structured-context/api';
import { buildSpaceGraph, loadSchema } from 'structured-context/api';
import wardleyMappingPlugin from '../src/index';
import { parseOwmString } from '../src/owm/adapter';
import { renderOwm } from '../src/owm/serializer';

describe('OWM Round-Trip', () => {
  const pluginDir = join(import.meta.dir, '..');
  const schemasDir = join(pluginDir, 'schemas');
  const schemaPath = join(schemasDir, 'wardley_map.json');

  const loadedSchema = loadSchema(schemaPath, [{ pluginName: 'wardley-mapping', schemasDir }]);

  async function roundTrip(fixtureRelativePath: string) {
    const fixturePath = join(import.meta.dir, fixtureRelativePath);
    const sourceOwm = readFileSync(fixturePath, 'utf8');

    // 1. Initial parse via plugin parse hook
    const ctx: PluginContext = {
      space: {
        name: 'test-space',
        path: fixturePath,
        plugins: { 'sctx-wardley-mapping': {} },
      },
      config: { spaces: [] },
      resolvedSchemaPath: schemaPath,
      schema: loadedSchema.schema,
      schemaRefRegistry: loadedSchema.schemaRefRegistry,
      schemaValidator: loadedSchema.schemaValidator,
      views: {},
      configDir: pluginDir,
      pluginConfig: {},
    };

    const parseResult = await wardleyMappingPlugin.parse!(ctx);
    expect(parseResult).not.toBeNull();
    const originalNodes = parseResult!.nodes;

    // 2. Build SpaceGraph from parsed nodes
    const spaceNodes: SpaceNode[] = originalNodes.map((n) => ({
      ...n,
      resolvedType: n.type,
      resolvedParents: [],
      resolvedLinks: [],
    }));
    const hierarchy = loadedSchema.schema.metadata.hierarchy;
    const graph = buildSpaceGraph(spaceNodes, hierarchy);

    // 3. Serialize: SpaceGraph -> OWM string
    const renderedOwm = renderOwm(ctx, graph);

    // 4. Re-parse: rendered OWM -> BaseNode[]
    const { nodes: reparsedNodes } = parseOwmString(renderedOwm, 'rendered.owm');

    return {
      originalNodes,
      reparsedNodes,
      renderedOwm,
      sourceOwm,
    };
  }

  it('preserves semantic structure of Tea Shop map', async () => {
    const { originalNodes, reparsedNodes } = await roundTrip('fixtures/tea-shop.owm');

    const origByTitle = new Map(originalNodes.map((n) => [n.title, n]));
    const reparsedByTitle = new Map(reparsedNodes.map((n) => [n.title, n]));

    // Check Map root
    const origMap = origByTitle.get('Tea Shop');
    const reparsedMap = reparsedByTitle.get('Tea Shop');
    expect(reparsedMap).toBeDefined();
    expect(reparsedMap?.schemaData.style).toBe(origMap?.schemaData.style);
    expect(reparsedMap?.schemaData.evolution).toEqual(origMap?.schemaData.evolution);
    expect(reparsedMap?.schemaData.annotationsBoxPosition).toEqual(origMap?.schemaData.annotationsBoxPosition);

    // Check Anchors
    for (const anchorTitle of ['Business', 'Public']) {
      const orig = origByTitle.get(anchorTitle);
      const reparsed = reparsedByTitle.get(anchorTitle);
      expect(reparsed).toBeDefined();
      expect(reparsed?.schemaData.visibility).toBe(orig?.schemaData.visibility);
      expect(reparsed?.schemaData.evolution).toBe(orig?.schemaData.evolution);
      expect(reparsed?.schemaData.dependsOn).toEqual(orig?.schemaData.dependsOn);
    }

    // Check Components
    for (const compTitle of ['Cup of Tea', 'Tea', 'Hot Water', 'Kettle', 'Power', 'Online Ordering']) {
      const orig = origByTitle.get(compTitle);
      const reparsed = reparsedByTitle.get(compTitle);
      expect(reparsed).toBeDefined();
      expect(reparsed?.schemaData.visibility).toBe(orig?.schemaData.visibility);
      expect(reparsed?.schemaData.evolution).toBe(orig?.schemaData.evolution);
      if (orig?.schemaData.dependsOn) {
        expect(reparsed?.schemaData.dependsOn).toEqual(orig.schemaData.dependsOn);
      }
    }

    // Decorators, movement, and pipeline on Kettle
    const origKettle = origByTitle.get('Kettle');
    const reparsedKettle = reparsedByTitle.get('Kettle');
    expect(reparsedKettle?.schemaData.method).toBe(origKettle?.schemaData.method);
    expect(reparsedKettle?.schemaData.inertia).toBe(origKettle?.schemaData.inertia);
    expect(reparsedKettle?.schemaData.evolveTo).toBe(origKettle?.schemaData.evolveTo);
    expect(reparsedKettle?.schemaData.evolvedName).toBe(origKettle?.schemaData.evolvedName);
    expect(reparsedKettle?.schemaData.pipeline).toEqual(origKettle?.schemaData.pipeline);

    // Pipeline children
    const campfire = reparsedByTitle.get('Campfire Kettle');
    expect(campfire).toBeDefined();
    expect(campfire?.schemaData.pipelineOf).toBe('[[Kettle]]');

    // Flow
    expect(reparsedByTitle.get('Online Ordering')?.schemaData.flowsTo).toEqual(['[[Payments]]']);
  });

  it('parse hook locates nodes relative to the space root', async () => {
    const { originalNodes } = await roundTrip('fixtures/tea-shop.owm');
    expect(new Set(originalNodes.map((n) => n.source?.file))).toEqual(new Set(['tea-shop.owm']));
  });

  it('preserves complex pipeline map', async () => {
    const { reparsedNodes } = await roundTrip('fixtures/complex-pipeline.owm');

    const reparsedByTitle = new Map(reparsedNodes.map((n) => [n.title, n]));

    expect(reparsedByTitle.get('Streaming Platform')).toBeDefined();

    const transcoding = reparsedByTitle.get('Transcoding');
    expect(transcoding?.schemaData.pipeline).toEqual({
      evolutionStart: 0.15,
      evolutionEnd: 0.65,
    });

    const cpuEncoder = reparsedByTitle.get('CPU Encoder');
    expect(cpuEncoder?.schemaData.pipelineOf).toBe('[[Transcoding]]');

    const compute = reparsedByTitle.get('Compute');
    expect(compute?.schemaData.pipeline).toEqual({
      evolutionStart: 0.5,
      evolutionEnd: 0.9,
    });

    const bareMetal = reparsedByTitle.get('Bare Metal');
    expect(bareMetal?.schemaData.pipelineOf).toBe('[[Compute]]');
  });
});
