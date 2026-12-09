import type { BaseNode, ParseIssue } from 'structured-context/api';
import { wikilinkToTarget } from 'structured-context/api';

/**
 * Infer missing coordinates for components.
 *
 * For components without explicit coordinates:
 * - If visibility is missing: compute from longest path below map/anchors in the value chain.
 * - If evolution is missing: default to 0.5.
 * - Records a `wm-position-missing` issue for each component whose position was inferred.
 */
export function inferMissingLayout(nodes: BaseNode[]): {
  nodes: BaseNode[];
  issues: ParseIssue[];
} {
  const issues: ParseIssue[] = [];
  const componentNodes = nodes.filter((n) => n.type === 'component');

  // Build incoming dependency map: who depends on this node? (upstream parents in value chain)
  // Upstream parent nodes hold `dependsOn: ["[[Target]]"]`
  const incomingParents = new Map<string, string[]>();
  for (const node of nodes) {
    const rawDeps = node.schemaData.dependsOn;
    if (Array.isArray(rawDeps)) {
      for (const dep of rawDeps) {
        if (typeof dep === 'string') {
          const target = wikilinkToTarget(dep);
          const list = incomingParents.get(target) ?? [];
          list.push(node.title);
          incomingParents.set(target, list);
        }
      }
    }
  }

  // Helper to find maximum distance from any anchor / root
  const nodeByTitle = new Map(nodes.map((n) => [n.title, n]));
  const memoDepth = new Map<string, number>();

  function getDepth(title: string, visited = new Set<string>()): number {
    if (memoDepth.has(title)) return memoDepth.get(title)!;
    if (visited.has(title)) return 0; // prevent cycle infinite recursion
    visited.add(title);

    const parents = incomingParents.get(title) ?? [];
    if (parents.length === 0) {
      memoDepth.set(title, 1);
      return 1;
    }

    let maxParentDepth = 0;
    for (const p of parents) {
      const parentNode = nodeByTitle.get(p);
      if (parentNode?.type === 'anchor' || parentNode?.type === 'wardley_map') {
        maxParentDepth = Math.max(maxParentDepth, 1);
      } else {
        maxParentDepth = Math.max(maxParentDepth, getDepth(p, new Set(visited)));
      }
    }

    const depth = maxParentDepth + 1;
    memoDepth.set(title, depth);
    return depth;
  }

  for (const comp of componentNodes) {
    let visibility = comp.schemaData.visibility as number | undefined;
    let evolution = comp.schemaData.evolution as number | undefined;
    let modified = false;

    if (visibility === undefined || typeof visibility !== 'number') {
      // Check if any incoming parents have known visibility
      const parents = incomingParents.get(comp.title) ?? [];
      const parentVisibilities = parents
        .map((p) => nodeByTitle.get(p)?.schemaData.visibility)
        .filter((v): v is number => typeof v === 'number');

      if (parentVisibilities.length > 0) {
        const minParentVis = Math.min(...parentVisibilities);
        visibility = Math.max(0.05, Math.round((minParentVis - 0.15) * 100) / 100);
      } else {
        const depth = getDepth(comp.title);
        // Scale downwards with depth
        visibility = Math.max(0.05, Math.round((0.95 - depth * 0.15) * 100) / 100);
      }
      comp.schemaData.visibility = visibility;
      modified = true;
    }

    if (evolution === undefined || typeof evolution !== 'number') {
      evolution = 0.5;
      comp.schemaData.evolution = evolution;
      modified = true;
    }

    if (modified) {
      if (!comp.source) throw new Error(`Component "${comp.title}" has no source location`);
      issues.push({
        source: comp.source,
        severity: 'warning',
        type: 'wm-position-missing',
        message: `Component "${comp.title}" missing explicit coordinates; inferred visibility ${visibility}, evolution ${evolution}`,
      });
    }
  }

  return { nodes, issues };
}
