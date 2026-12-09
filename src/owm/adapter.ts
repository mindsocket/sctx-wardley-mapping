import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { parseDSLWithDiagnostics } from '@miragon/wardley-dsl';
import type {
  AcceleratorElement,
  AnnotationElement,
  AttitudeElement,
  NoteElement,
} from '@miragon/wardley-schema-model';
import type { BaseNode, ParseIssue, ParseResult, PluginContext } from 'structured-context/api';
import { formatWikilink } from 'structured-context/api';
import type { NodeId } from 'structured-context/types';
import { inferMissingLayout } from '../layout';

export const DEFAULT_EXTENSIONS = ['.owm', '.wm'];

function findLineNumber(lines: string[], keyword: string, term: string): number | undefined {
  const normTerm = term.trim().toLowerCase();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.trim().toLowerCase();
    if (l.startsWith(keyword.toLowerCase()) && l.includes(normTerm)) {
      return i + 1;
    }
  }
  return undefined;
}

/**
 * Pure parser: converts OWM DSL string to BaseNode[] and ParseIssue[].
 */
export function parseOwmString(
  text: string,
  filePath = 'map.owm',
): {
  nodes: BaseNode[];
  parseIssues: ParseIssue[];
  diagnostics: Record<string, number | string | string[]>;
} {
  const lines = text.split(/\r?\n/);
  const { map, diagnostics } = parseDSLWithDiagnostics(text);
  const parseIssues: ParseIssue[] = [];

  // Track lines handled by recovery
  const recoveredLines = new Set<string>();
  const recoveredComponents: string[] = [];
  const recoveredEdges: { from: string; to: string; label?: string }[] = [];

  if (map.rawPassthrough) {
    for (const raw of map.rawPassthrough) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('#')) {
        continue;
      }
      const compMatch = trimmed.match(/^component\s+([^[(]+)$/i);
      if (compMatch) {
        recoveredComponents.push(compMatch[1]!.trim());
        recoveredLines.add(trimmed);
        continue;
      }
      const linkMatch = trimmed.match(/^([^->+]+)->([^;]+)(?:;\s*(.*))?$/);
      if (linkMatch) {
        recoveredEdges.push({
          from: linkMatch[1]!.trim(),
          to: linkMatch[2]!.trim(),
          label: linkMatch[3]?.trim(),
        });
        recoveredLines.add(trimmed);
      }
    }
  }

  for (const diag of diagnostics) {
    if (recoveredLines.has(diag.text.trim()) || diag.message.includes('not found')) {
      // Diagnostic was caused by a recovered bare component/link
      continue;
    }
    parseIssues.push({
      source: { file: filePath, line: diag.line },
      severity: 'warning',
      type: 'parse',
      message: diag.message,
    });
  }

  // Non-comment lines from rawPassthrough that were not recovered
  if (map.rawPassthrough) {
    for (const raw of map.rawPassthrough) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('#')) {
        continue;
      }
      if (recoveredLines.has(trimmed)) {
        continue;
      }
      if (!diagnostics.some((d) => d.text.trim() === trimmed)) {
        parseIssues.push({
          source: { file: filePath },
          severity: 'warning',
          type: 'parse',
          message: `Unrecognized DSL line: "${trimmed}"`,
        });
      }
    }
  }

  const nodes: BaseNode[] = [];
  const mapTitle = map.config.title || basename(filePath, extname(filePath)) || 'Wardley Map';

  // 1. Build element lookup
  const elementById = new Map<string, (typeof map.elements)[number]>();
  for (const elem of map.elements) {
    elementById.set(elem.id, elem);
  }

  // Identify pipeline elements and their child memberships
  const pipelineElements = map.elements.filter((e) => e.elementType === 'pipeline');
  const pipelineByLabel = new Map<string, (typeof pipelineElements)[number]>();
  const pipelineById = new Map<string, (typeof pipelineElements)[number]>();
  for (const p of pipelineElements) {
    pipelineByLabel.set(p.label, p);
    pipelineById.set(p.id, p);
  }

  // Collect anchors for root map node
  const anchorElements = map.elements.filter((e) => e.elementType === 'anchor');
  const anchorWikilinks = anchorElements.map((a) => formatWikilink(a.label));

  // Map root node
  const mapSchemaData: Record<string, unknown> = {
    type: 'wardley_map',
    title: mapTitle,
  };
  if (anchorWikilinks.length > 0) {
    mapSchemaData.anchors = anchorWikilinks;
  }
  if (map.config.style) {
    mapSchemaData.style = map.config.style;
  }
  if (map.config.size) {
    mapSchemaData.size = { width: map.config.size.width, height: map.config.size.height };
  }
  if (map.config.evolutionLabels) {
    mapSchemaData.evolution = [...map.config.evolutionLabels];
  }
  if (map.config.stageBoundaries) {
    mapSchemaData.stageBoundaries = [...map.config.stageBoundaries];
  }
  if (map.config.yAxisLabel || map.config.yAxisEndLabels) {
    if (map.config.yAxisEndLabels) {
      mapSchemaData.yAxis = {
        label: map.config.yAxisLabel || '',
        bottom: map.config.yAxisEndLabels[0],
        top: map.config.yAxisEndLabels[1],
      };
    } else {
      mapSchemaData.yAxis = map.config.yAxisLabel;
    }
  }
  if (map.config.annotationsBoxPosition) {
    mapSchemaData.annotationsBoxPosition = {
      visibility: map.config.annotationsBoxPosition.visibility,
      evolution: map.config.annotationsBoxPosition.evolution,
    };
  }

  const mapLine = findLineNumber(lines, 'title', mapTitle) ?? 1;
  nodes.push({
    id: `${filePath}#${mapTitle}` as NodeId,
    title: mapTitle,
    type: 'wardley_map',
    schemaData: mapSchemaData,
    linkTargets: [mapTitle],
    source: { file: filePath, line: mapLine },
  });

  // Helper to extract outgoing edges for a given element id
  function getOutgoingEdges(fromId: string) {
    const dependsOn: string[] = [];
    const linkLabels: Record<string, string> = {};
    const flowsTo: string[] = [];
    const flowDetails: Record<string, { value?: string; bidirectional?: boolean; label?: string }> = {};

    for (const edge of map.edges) {
      if (edge.from !== fromId) continue;
      const targetElem = elementById.get(edge.to);
      if (!targetElem) continue;
      const targetTitle = targetElem.label;

      if (edge.edgeType === 'dependency') {
        dependsOn.push(formatWikilink(targetTitle));
        if (edge.label) {
          linkLabels[targetTitle] = edge.label;
        }
      } else if (edge.edgeType === 'flow') {
        flowsTo.push(formatWikilink(targetTitle));
        const detail: { value?: string; bidirectional?: boolean; label?: string } = {};
        if (edge.flowValue) detail.value = edge.flowValue;
        if (edge.bidirectional) detail.bidirectional = true;
        if (edge.label) detail.label = edge.label;
        if (Object.keys(detail).length > 0) {
          flowDetails[targetTitle] = detail;
        }
      }
    }

    return { dependsOn, linkLabels, flowsTo, flowDetails };
  }

  // 2. Anchors
  for (const anchor of anchorElements) {
    const { dependsOn, linkLabels } = getOutgoingEdges(anchor.id);
    const schemaData: Record<string, unknown> = {
      type: 'anchor',
      title: anchor.label,
      visibility: anchor.position.visibility,
      evolution: anchor.position.evolution,
    };
    if (anchor.labelOffset) {
      schemaData.labelOffset = { dx: anchor.labelOffset.dx, dy: anchor.labelOffset.dy };
    }
    if (dependsOn.length > 0) {
      schemaData.dependsOn = dependsOn;
    }
    if (Object.keys(linkLabels).length > 0) {
      schemaData.linkLabels = linkLabels;
    }

    const line = findLineNumber(lines, 'anchor', anchor.label);
    nodes.push({
      id: `${filePath}#${anchor.label}` as NodeId,
      title: anchor.label,
      type: 'anchor',
      schemaData,
      linkTargets: [anchor.label],
      source: { file: filePath, line },
    });
  }

  // 3. Components (and submaps)
  // Track component labels to see if a pipeline had no explicit component line
  const componentsSeen = new Set<string>();

  const componentElements = map.elements.filter((e) => e.elementType === 'component' || e.elementType === 'submap');

  for (const comp of componentElements) {
    componentsSeen.add(comp.label);
    const { dependsOn, linkLabels, flowsTo, flowDetails } = getOutgoingEdges(comp.id);
    const schemaData: Record<string, unknown> = {
      type: 'component',
      title: comp.label,
      visibility: comp.position.visibility,
      evolution: comp.position.evolution,
    };

    if (comp.labelOffset) {
      schemaData.labelOffset = { dx: comp.labelOffset.dx, dy: comp.labelOffset.dy };
    }

    if (comp.elementType === 'component') {
      if (comp.decorators?.method) schemaData.method = comp.decorators.method;
      if (comp.decorators?.market) schemaData.market = true;
      if (comp.decorators?.ecosystem) schemaData.ecosystem = true;
      if (comp.decorators?.inertia) schemaData.inertia = true;
      if (comp.color) schemaData.color = comp.color;

      if (comp.movement) {
        schemaData.evolveTo = comp.movement.targetEvolution;
        if (comp.movement.newLabel) schemaData.evolvedName = comp.movement.newLabel;
        if (comp.movement.labelOffset) {
          schemaData.evolveLabelOffset = {
            dx: comp.movement.labelOffset.dx,
            dy: comp.movement.labelOffset.dy,
          };
        }
      }

      // Check if this component is the parent of a pipeline
      const matchingPipeline = pipelineByLabel.get(comp.label);
      if (matchingPipeline) {
        schemaData.pipeline = {
          evolutionStart: matchingPipeline.evolutionStart,
          evolutionEnd: matchingPipeline.evolutionEnd,
        };
      }

      // Check if this component is a child inside a pipeline
      if (comp.pipelineId) {
        const parentPipeline = pipelineById.get(comp.pipelineId);
        if (parentPipeline) {
          schemaData.pipelineOf = formatWikilink(parentPipeline.label);
        }
      }

      if (comp.url) {
        schemaData.url = comp.url;
      }
    } else if (comp.elementType === 'submap') {
      schemaData.submap = true;
      if (comp.urlRef) {
        schemaData.url = comp.urlRef;
      }
    }

    if (dependsOn.length > 0) schemaData.dependsOn = dependsOn;
    if (Object.keys(linkLabels).length > 0) schemaData.linkLabels = linkLabels;
    if (flowsTo.length > 0) schemaData.flowsTo = flowsTo;
    if (Object.keys(flowDetails).length > 0) schemaData.flowDetails = flowDetails;

    const line =
      findLineNumber(lines, comp.elementType === 'submap' ? 'submap' : 'component', comp.label) ??
      findLineNumber(lines, 'pipeline', comp.label);

    nodes.push({
      id: `${filePath}#${comp.label}` as NodeId,
      title: comp.label,
      type: 'component',
      schemaData,
      linkTargets: [comp.label],
      source: { file: filePath, line },
    });
  }

  // If there are pipeline elements that had no preceding component declaration, create the component node
  for (const p of pipelineElements) {
    if (!componentsSeen.has(p.label)) {
      const { dependsOn, linkLabels, flowsTo, flowDetails } = getOutgoingEdges(p.id);
      const schemaData: Record<string, unknown> = {
        type: 'component',
        title: p.label,
        visibility: p.position.visibility,
        evolution: (p.evolutionStart + p.evolutionEnd) / 2,
        pipeline: {
          evolutionStart: p.evolutionStart,
          evolutionEnd: p.evolutionEnd,
        },
      };
      if (dependsOn.length > 0) schemaData.dependsOn = dependsOn;
      if (Object.keys(linkLabels).length > 0) schemaData.linkLabels = linkLabels;
      if (flowsTo.length > 0) schemaData.flowsTo = flowsTo;
      if (Object.keys(flowDetails).length > 0) schemaData.flowDetails = flowDetails;

      const line = findLineNumber(lines, 'pipeline', p.label);
      nodes.push({
        id: `${filePath}#${p.label}` as NodeId,
        title: p.label,
        type: 'component',
        schemaData,
        linkTargets: [p.label],
        source: { file: filePath, line },
      });
      componentsSeen.add(p.label);
    }
  }
  // Recovered bare component declarations (without coordinates)
  for (const compTitle of recoveredComponents) {
    if (!componentsSeen.has(compTitle)) {
      const line = findLineNumber(lines, 'component', compTitle);
      nodes.push({
        id: `${filePath}#${compTitle}` as NodeId,
        title: compTitle,
        type: 'component',
        schemaData: {
          type: 'component',
          title: compTitle,
        },
        linkTargets: [compTitle],
        source: { file: filePath, line },
      });
      componentsSeen.add(compTitle);
    }
  }

  // Connect recovered edges
  for (const edge of recoveredEdges) {
    const fromNode = nodes.find((n) => n.title === edge.from);
    if (fromNode) {
      const deps = (fromNode.schemaData.dependsOn as string[]) || [];
      const link = formatWikilink(edge.to);
      if (!deps.includes(link)) {
        deps.push(link);
        fromNode.schemaData.dependsOn = deps;
      }
      if (edge.label) {
        const labels = (fromNode.schemaData.linkLabels as Record<string, string>) || {};
        labels[edge.to] = edge.label;
        fromNode.schemaData.linkLabels = labels;
      }
    }
  }

  // 4. Notes
  let noteIndex = 1;
  const noteElements = map.elements.filter((e): e is NoteElement => e.elementType === 'note');
  for (const note of noteElements) {
    const title = `Note ${noteIndex++}`;
    const line = findLineNumber(lines, 'note', note.label.slice(0, 15));
    nodes.push({
      id: `${filePath}#${title}` as NodeId,
      title,
      type: 'note',
      content: note.label,
      schemaData: {
        type: 'note',
        title,
        content: note.label,
        visibility: note.position.visibility,
        evolution: note.position.evolution,
      },
      linkTargets: [title],
      source: { file: filePath, line },
    });
  }

  // 5. Annotations
  const annotationElements = map.elements.filter((e): e is AnnotationElement => e.elementType === 'annotation');
  for (const anno of annotationElements) {
    const title = `Annotation ${anno.number}`;
    const textContent = anno.text || anno.label;
    const line = findLineNumber(lines, 'annotation', String(anno.number));
    nodes.push({
      id: `${filePath}#${title}` as NodeId,
      title,
      type: 'annotation',
      content: textContent,
      schemaData: {
        type: 'annotation',
        title,
        number: anno.number,
        content: textContent,
        positions: anno.positions.map((p) => ({
          visibility: p.visibility,
          evolution: p.evolution,
        })),
      },
      linkTargets: [title],
      source: { file: filePath, line },
    });
  }

  // 6. Attitudes
  const attitudeCounters: Record<string, number> = {
    pioneers: 1,
    settlers: 1,
    townplanners: 1,
  };
  const attitudeElements = map.elements.filter((e): e is AttitudeElement => e.elementType === 'attitude');
  for (const att of attitudeElements) {
    const kind = att.kind;
    const count = attitudeCounters[kind] ?? 1;
    attitudeCounters[kind] = count + 1;
    const kindCapitalized = kind.charAt(0).toUpperCase() + kind.slice(1);
    const title = `${kindCapitalized} ${count}`;
    const line = findLineNumber(lines, kind, '');

    nodes.push({
      id: `${filePath}#${title}` as NodeId,
      title,
      type: 'attitude',
      schemaData: {
        type: 'attitude',
        title,
        kind,
        visibility: att.position.visibility,
        evolution: att.position.evolution,
        corner2: {
          visibility: att.corner2.visibility,
          evolution: att.corner2.evolution,
        },
      },
      linkTargets: [title],
      source: { file: filePath, line },
    });
  }

  // 7. Accelerators
  const acceleratorElements = map.elements.filter((e): e is AcceleratorElement => e.elementType === 'accelerator');
  for (const accel of acceleratorElements) {
    const line = findLineNumber(
      lines,
      accel.direction === 'deaccelerate' ? 'deaccelerator' : 'accelerator',
      accel.label,
    );
    nodes.push({
      id: `${filePath}#${accel.label}` as NodeId,
      title: accel.label,
      type: 'accelerator',
      schemaData: {
        type: 'accelerator',
        title: accel.label,
        direction: accel.direction,
        visibility: accel.position.visibility,
        evolution: accel.position.evolution,
      },
      linkTargets: [accel.label],
      source: { file: filePath, line },
    });
  }

  // Layout inference for missing coordinates
  const { nodes: layoutNodes, issues: layoutIssues } = inferMissingLayout(nodes);
  parseIssues.push(...layoutIssues);

  const diagnosticsRecord: Record<string, number | string | string[]> = {
    totalElements: map.elements.length,
    totalEdges: map.edges.length,
  };

  return {
    nodes: layoutNodes,
    parseIssues,
    diagnostics: diagnosticsRecord,
  };
}

/**
 * Plugin parse hook for Online Wardley Maps DSL.
 */
export async function parseOwm(context: PluginContext): Promise<ParseResult | null> {
  const rawPath = context.space.path;
  const targetPath = isAbsolute(rawPath) ? rawPath : resolve(context.configDir, rawPath);

  if (!existsSync(targetPath)) {
    return null;
  }

  const stat = statSync(targetPath);
  const extensions = (context.pluginConfig?.extensions as string[]) ?? DEFAULT_EXTENSIONS;
  const isWardleyPluginConfigured = Boolean(
    context.space.plugins?.['sctx-wardley-mapping'] || context.space.plugins?.['wardley-mapping'],
  );

  let fileToParse: string | null = null;

  if (stat.isFile()) {
    const ext = extname(targetPath).toLowerCase();
    if (extensions.includes(ext) || isWardleyPluginConfigured) {
      fileToParse = targetPath;
    }
  }

  if (!fileToParse) {
    return null;
  }

  const content = readFileSync(fileToParse, 'utf8');
  // SourceLocation.file is relative to the space root, which for a single-file space is the file itself.
  const { nodes, parseIssues, diagnostics } = parseOwmString(content, basename(fileToParse));

  return {
    nodes,
    parseIssues,
    diagnostics,
  };
}
