export interface GraphNode {
  id: string;
  dependsOn: string[];
}

/**
 * Returns the ids along one cycle, first id repeated at the end, or null if
 * the graph is acyclic. Naming the cycle gives the user something to fix.
 */
export function findCycle(nodes: GraphNode[]): string[] | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const done = new Set<string>();
  const path: string[] = [];

  function visit(id: string): string[] | null {
    if (done.has(id)) return null;
    const seenAt = path.indexOf(id);
    if (seenAt !== -1) return [...path.slice(seenAt), id];

    path.push(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    path.pop();
    done.add(id);
    return null;
  }

  for (const node of nodes) {
    const cycle = visit(node.id);
    // The walk follows "depends on" edges. Reverse it so it reads in run order.
    if (cycle) return cycle.reverse();
  }
  return null;
}

/** Every task that must finish before this one, directly or through others. */
export function findAncestors(nodes: GraphNode[], id: string): Set<string> {
  const dependencies = new Map(nodes.map((node) => [node.id, node.dependsOn]));
  // Adding to a Set while iterating it also visits the additions, each only once.
  const ancestors = new Set(dependencies.get(id));
  for (const ancestor of ancestors) {
    for (const next of dependencies.get(ancestor) ?? []) ancestors.add(next);
  }
  return ancestors;
}
