import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSchema } from 'structured-context/api';
import { parseOwmString } from '../src/owm/adapter';

describe('OWM Adapter', () => {
  const fixturePath = join(import.meta.dir, 'fixtures/tea-shop.owm');
  const dslContent = readFileSync(fixturePath, 'utf8');

  it('parses Tea Shop fixture into BaseNodes', () => {
    const { nodes, parseIssues } = parseOwmString(dslContent, 'fixtures/tea-shop.owm');

    expect(nodes.length).toBeGreaterThan(10);
    expect(parseIssues.filter((i) => i.severity === 'error')).toHaveLength(0);

    const nodeByTitle = new Map(nodes.map((n) => [n.title, n]));

    // Map root
    const mapNode = nodeByTitle.get('Tea Shop');
    expect(mapNode).toBeDefined();
    expect(mapNode?.type).toBe('wardley_map');
    expect(mapNode?.schemaData.anchors).toEqual(['[[Business]]', '[[Public]]']);
    expect(mapNode?.schemaData.style).toBe('wardley');
    expect(mapNode?.schemaData.evolution).toEqual(['Uncharted', 'Emerging', 'Good', 'Best']);
    expect(mapNode?.schemaData.annotationsBoxPosition).toEqual({ visibility: 0.72, evolution: 0.03 });

    // Anchors
    const business = nodeByTitle.get('Business');
    expect(business).toBeDefined();
    expect(business?.type).toBe('anchor');
    expect(business?.schemaData.visibility).toBe(0.95);
    expect(business?.schemaData.evolution).toBe(0.63);
    expect(business?.schemaData.dependsOn).toEqual(['[[Cup of Tea]]']);

    // Component Cup of Tea
    const cup = nodeByTitle.get('Cup of Tea');
    expect(cup).toBeDefined();
    expect(cup?.type).toBe('component');
    expect(cup?.schemaData.visibility).toBe(0.79);
    expect(cup?.schemaData.evolution).toBe(0.61);
    expect(cup?.schemaData.labelOffset).toEqual({ dx: 19, dy: -4 });
    expect(cup?.schemaData.dependsOn).toEqual(['[[Cup]]', '[[Tea]]', '[[Hot Water]]']);

    // Labelled dependency
    const hotWater = nodeByTitle.get('Hot Water');
    expect(hotWater?.schemaData.dependsOn).toEqual(['[[Water]]', '[[Kettle]]']);
    expect((hotWater?.schemaData.linkLabels as Record<string, string>)?.Kettle).toBe('boils water');

    // Market
    expect(nodeByTitle.get('Tea Merchants')?.schemaData.market).toBe(true);

    // Component Kettle with decorators, movement, pipeline
    const kettle = nodeByTitle.get('Kettle');
    expect(kettle).toBeDefined();
    expect(kettle?.schemaData.method).toBe('buy');
    expect(kettle?.schemaData.inertia).toBe(true);
    expect(kettle?.schemaData.evolveTo).toBe(0.62);
    expect(kettle?.schemaData.evolvedName).toBe('Electric Kettle');
    expect(kettle?.schemaData.pipeline).toEqual({ evolutionStart: 0.5, evolutionEnd: 0.63 });
    expect(kettle?.schemaData.dependsOn).toEqual(['[[Power]]']);

    // Pipeline children
    const campfire = nodeByTitle.get('Campfire Kettle');
    expect(campfire).toBeDefined();
    expect(campfire?.schemaData.pipelineOf).toBe('[[Kettle]]');

    // Submap
    const ordering = nodeByTitle.get('Online Ordering');
    expect(ordering).toBeDefined();
    expect(ordering?.schemaData.submap).toBe(true);
    expect(ordering?.schemaData.url).toContain('https://onlinewardleymaps.com');

    // Flow link, alongside a dependency between the same components
    expect(ordering?.schemaData.dependsOn).toEqual(['[[Cup of Tea]]', '[[Payments]]']);
    expect(ordering?.schemaData.flowsTo).toEqual(['[[Payments]]']);
    expect((ordering?.schemaData.flowDetails as Record<string, { value?: string }>)?.Payments?.value).toBe('$3.50');

    // Note & Annotation
    const note1 = nodeByTitle.get('Note 1');
    expect(note1).toBeDefined();
    expect(note1?.content).toBe('Buy commodities and build what differentiates');

    const anno1 = nodeByTitle.get('Annotation 1');
    expect(anno1).toBeDefined();
    expect(anno1?.schemaData.number).toBe(1);
    expect(anno1?.content).toContain('Standardising power allows kettles to evolve faster');

    // Attitude & Accelerator
    const pioneers = nodeByTitle.get('Pioneers 1');
    expect(pioneers).toBeDefined();
    expect(pioneers?.schemaData.kind).toBe('pioneers');

    const accel = nodeByTitle.get('Cheaper Electric Kettles');
    expect(accel).toBeDefined();
    expect(accel?.schemaData.direction).toBe('accelerate');
  });

  it('all parsed nodes validate against wardley_map.json schema', () => {
    const { nodes } = parseOwmString(dslContent, 'fixtures/tea-shop.owm');
    const schemasDir = join(import.meta.dir, '../schemas');
    const schemaPath = join(schemasDir, 'wardley_map.json');

    const { schemaValidator } = loadSchema(schemaPath, [{ pluginName: 'wardley-mapping', schemasDir }]);

    for (const node of nodes) {
      const valid = schemaValidator(node.schemaData);
      if (!valid) {
        console.error(`Validation failed for node "${node.title}":`, schemaValidator.errors);
      }
      expect(valid).toBe(true);
    }
  });

  it('infers missing layout coordinates and reports warning', () => {
    const partialDsl = `
title Missing Coords Map
anchor User [0.95, 0.5]
component Frontend
component Backend
User->Frontend
Frontend->Backend
`;
    const { nodes, parseIssues } = parseOwmString(partialDsl, 'partial.owm');
    const frontend = nodes.find((n) => n.title === 'Frontend');
    const backend = nodes.find((n) => n.title === 'Backend');

    expect(frontend?.schemaData.visibility).toBeDefined();
    expect(frontend?.schemaData.evolution).toBe(0.5);
    expect(backend?.schemaData.visibility).toBeDefined();
    expect(backend?.schemaData.evolution).toBe(0.5);

    // Frontend is higher than Backend
    expect(frontend?.schemaData.visibility as number).toBeGreaterThan(backend?.schemaData.visibility as number);

    const missingIssues = parseIssues.filter((i) => i.type === 'wm-position-missing');
    expect(missingIssues.map((i) => i.source)).toEqual([
      { file: 'partial.owm', line: 4 },
      { file: 'partial.owm', line: 5 },
    ]);
  });
});
