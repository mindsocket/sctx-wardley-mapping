import { serializeDSL, slug } from '@miragon/wardley-dsl';
import type {
  AcceleratorDirection,
  AcceleratorElement,
  AnchorElement,
  AnnotationElement,
  AttitudeElement,
  AttitudeKind,
  ComponentDecorators,
  ComponentElement,
  Coordinate,
  DependencyLink,
  FlowLink,
  MapConfig,
  MapEdge,
  MapElement,
  MapStyle,
  Movement,
  NoteElement,
  PipelineElement,
  SubmapElement,
  WardleyMap,
} from '@miragon/wardley-schema-model';
import type { PluginContext, RenderOptions, SpaceGraph } from 'structured-context/api';
import { wikilinkToTarget } from 'structured-context/api';

/**
 * Convert a SpaceGraph to an Online Wardley Maps DSL string.
 */
export function renderOwm(context: PluginContext, graph: SpaceGraph, _options?: RenderOptions): string {
  const allNodes = Array.from(graph.nodes.values());
  const mapNode = allNodes.find((n) => n.resolvedType === 'wardley_map');

  // 1. Build MapConfig
  const title = mapNode?.title ?? context.space.name ?? 'Wardley Map';
  const config: MapConfig = {
    title,
    ...(mapNode?.schemaData.style ? { style: mapNode.schemaData.style as MapStyle } : {}),
    ...(mapNode?.schemaData.size ? { size: mapNode.schemaData.size as { width: number; height: number } } : {}),
    ...(mapNode?.schemaData.evolution
      ? { evolutionLabels: mapNode.schemaData.evolution as unknown as [string, string, string, string] }
      : {}),
    ...(mapNode?.schemaData.stageBoundaries
      ? { stageBoundaries: mapNode.schemaData.stageBoundaries as unknown as [number, number, number] }
      : {}),
    ...(mapNode?.schemaData.annotationsBoxPosition
      ? { annotationsBoxPosition: mapNode.schemaData.annotationsBoxPosition as Coordinate }
      : {}),
  };

  if (mapNode?.schemaData.yAxis) {
    const yAxis = mapNode.schemaData.yAxis;
    if (typeof yAxis === 'string') {
      (config as { yAxisLabel?: string }).yAxisLabel = yAxis;
    } else if (typeof yAxis === 'object' && yAxis !== null) {
      const obj = yAxis as { label?: string; bottom?: string; top?: string };
      if (obj.label) (config as { yAxisLabel?: string }).yAxisLabel = obj.label;
      if (obj.bottom && obj.top) {
        (config as { yAxisEndLabels?: [string, string] }).yAxisEndLabels = [obj.bottom, obj.top];
      }
    }
  }

  // 2. Map elements & register ID lookup
  const elements: MapElement[] = [];
  const edges: MapEdge[] = [];
  const titleToId = new Map<string, string>();

  // Pipeline tracking: parentTitle -> PipelineElement
  const pipelineByTitle = new Map<string, PipelineElement>();

  // First pass: register IDs
  for (const node of allNodes) {
    const type = node.resolvedType;
    if (type === 'wardley_map') continue;

    let id: string;
    if (type === 'anchor') {
      id = `anchor_${slug(node.title)}`;
    } else if (type === 'component') {
      id = node.schemaData.submap ? `submap_${slug(node.title)}` : `cmp_${slug(node.title)}`;
    } else if (type === 'note') {
      id = `note_${slug(node.title)}`;
    } else if (type === 'annotation') {
      id = `anno_${node.schemaData.number ?? slug(node.title)}`;
    } else if (type === 'attitude') {
      id = `attitude_${node.schemaData.kind ?? 'pioneers'}_${slug(node.title)}`;
    } else if (type === 'accelerator') {
      id = `accel_${slug(node.title)}`;
    } else {
      id = `elem_${slug(node.title)}`;
    }

    titleToId.set(node.title, id);
  }

  // Second pass: construct elements
  for (const node of allNodes) {
    const type = node.resolvedType;
    if (type === 'wardley_map') continue;

    const id = titleToId.get(node.title)!;
    const visibility = typeof node.schemaData.visibility === 'number' ? node.schemaData.visibility : 0.5;
    const evolution = typeof node.schemaData.evolution === 'number' ? node.schemaData.evolution : 0.5;
    const position: Coordinate = { visibility, evolution };
    const labelOffset = node.schemaData.labelOffset as { dx: number; dy: number } | undefined;

    if (type === 'anchor') {
      const anchorElem: AnchorElement = {
        id,
        elementType: 'anchor',
        label: node.title,
        position,
        ...(labelOffset ? { labelOffset } : {}),
      };
      elements.push(anchorElem);
    } else if (type === 'component') {
      if (node.schemaData.submap) {
        const submapElem: SubmapElement = {
          id,
          elementType: 'submap',
          label: node.title,
          position,
          ...(labelOffset ? { labelOffset } : {}),
          ...(typeof node.schemaData.url === 'string' ? { urlRef: node.schemaData.url } : {}),
        };
        elements.push(submapElem);
      } else {
        const decorators: ComponentDecorators = {
          ...(node.schemaData.method ? { method: node.schemaData.method as ComponentDecorators['method'] } : {}),
          ...(node.schemaData.market ? { market: true } : {}),
          ...(node.schemaData.ecosystem ? { ecosystem: true } : {}),
          ...(node.schemaData.inertia ? { inertia: true } : {}),
        };

        let movement: Movement | undefined;
        if (typeof node.schemaData.evolveTo === 'number') {
          movement = {
            targetEvolution: node.schemaData.evolveTo,
            ...(typeof node.schemaData.evolvedName === 'string' ? { newLabel: node.schemaData.evolvedName } : {}),
            ...(node.schemaData.evolveLabelOffset
              ? { labelOffset: node.schemaData.evolveLabelOffset as { dx: number; dy: number } }
              : {}),
          };
        }

        const compElem: ComponentElement = {
          id,
          elementType: 'component',
          label: node.title,
          position,
          ...(labelOffset ? { labelOffset } : {}),
          ...(Object.keys(decorators).length > 0 ? { decorators } : {}),
          ...(movement ? { movement } : {}),
          ...(typeof node.schemaData.color === 'string' ? { color: node.schemaData.color } : {}),
          ...(typeof node.schemaData.url === 'string' ? { url: node.schemaData.url } : {}),
        };
        elements.push(compElem);

        // If component defines pipeline bounds, register pipeline element
        const rawPipeline = node.schemaData.pipeline as { evolutionStart: number; evolutionEnd: number } | undefined;
        if (
          rawPipeline &&
          typeof rawPipeline.evolutionStart === 'number' &&
          typeof rawPipeline.evolutionEnd === 'number'
        ) {
          const pipeElem: PipelineElement = {
            id: `pipeline_${slug(node.title)}`,
            elementType: 'pipeline',
            label: node.title,
            position: {
              visibility,
              evolution: (rawPipeline.evolutionStart + rawPipeline.evolutionEnd) / 2,
            },
            evolutionStart: rawPipeline.evolutionStart,
            evolutionEnd: rawPipeline.evolutionEnd,
            childIds: [],
          };
          pipelineByTitle.set(node.title, pipeElem);
          elements.push(pipeElem);
        }
      }
    } else if (type === 'note') {
      const text = node.content || (node.schemaData.content as string) || node.title;
      const noteElem: NoteElement = {
        id,
        elementType: 'note',
        label: text,
        position,
      };
      elements.push(noteElem);
    } else if (type === 'annotation') {
      const text = node.content || (node.schemaData.content as string) || node.title;
      const positions = (node.schemaData.positions as Coordinate[]) || [position];
      const annoElem: AnnotationElement = {
        id,
        elementType: 'annotation',
        label: text,
        text,
        number: typeof node.schemaData.number === 'number' ? node.schemaData.number : 1,
        positions,
        position: positions[0] || position,
      };
      elements.push(annoElem);
    } else if (type === 'attitude') {
      const kind = (node.schemaData.kind as AttitudeKind) || 'pioneers';
      const corner2 = (node.schemaData.corner2 as Coordinate) || {
        visibility: Math.max(0, visibility - 0.2),
        evolution: Math.min(1, evolution + 0.2),
      };
      const attElem: AttitudeElement = {
        id,
        elementType: 'attitude',
        label: '',
        kind,
        position,
        corner2,
      };
      elements.push(attElem);
    } else if (type === 'accelerator') {
      const accelElem: AcceleratorElement = {
        id,
        elementType: 'accelerator',
        label: node.title,
        direction: (node.schemaData.direction as AcceleratorDirection) || 'accelerate',
        position,
      };
      elements.push(accelElem);
    }
  }

  // Connect pipeline children
  for (const node of allNodes) {
    if (node.resolvedType !== 'component') continue;
    if (typeof node.schemaData.pipelineOf === 'string') {
      const parentTitle = wikilinkToTarget(node.schemaData.pipelineOf);
      const pipelineElem = pipelineByTitle.get(parentTitle);
      const compId = titleToId.get(node.title);
      if (pipelineElem && compId) {
        (pipelineElem.childIds as string[]).push(compId);
        const comp = elements.find((e) => e.id === compId) as ComponentElement | undefined;
        if (comp) {
          (comp as { pipelineId?: string }).pipelineId = pipelineElem.id;
          (comp as { position: Coordinate }).position = {
            visibility: pipelineElem.position.visibility,
            evolution: comp.position.evolution,
          };
        }
      }
    }
  }

  // 3. Build Edges (dependency links and flow links)
  let edgeCounter = 1;
  for (const node of allNodes) {
    const fromId = titleToId.get(node.title);
    if (!fromId) continue;

    // Dependencies
    const rawDeps = node.schemaData.dependsOn;
    if (Array.isArray(rawDeps)) {
      const linkLabels = (node.schemaData.linkLabels as Record<string, string>) || {};
      for (const dep of rawDeps) {
        if (typeof dep !== 'string') continue;
        const targetTitle = wikilinkToTarget(dep);
        const toId = titleToId.get(targetTitle);
        if (!toId) continue;

        const depLink: DependencyLink = {
          id: `dep_${edgeCounter++}`,
          edgeType: 'dependency',
          from: fromId,
          to: toId,
          ...(linkLabels[targetTitle] ? { label: linkLabels[targetTitle] } : {}),
        };
        edges.push(depLink);
      }
    }

    // Flows
    const rawFlows = node.schemaData.flowsTo;
    if (Array.isArray(rawFlows)) {
      const flowDetails =
        (node.schemaData.flowDetails as Record<string, { value?: string; bidirectional?: boolean; label?: string }>) ||
        {};
      for (const flow of rawFlows) {
        if (typeof flow !== 'string') continue;
        const targetTitle = wikilinkToTarget(flow);
        const toId = titleToId.get(targetTitle);
        if (!toId) continue;

        const detail = flowDetails[targetTitle];
        const flowLink: FlowLink = {
          id: `flow_${edgeCounter++}`,
          edgeType: 'flow',
          from: fromId,
          to: toId,
          ...(detail?.value ? { flowValue: detail.value } : {}),
          ...(detail?.bidirectional ? { bidirectional: true } : {}),
          ...(detail?.label ? { label: detail.label } : {}),
        };
        edges.push(flowLink);
      }
    }
  }

  const wardleyMap: WardleyMap = {
    schemaVersion: 1,
    config,
    elements,
    edges,
  };

  return serializeDSL(wardleyMap);
}
