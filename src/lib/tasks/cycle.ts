/**
 * Pure cycle-detection helpers for task dependencies. Lives in `src/lib`
 * (no `server-only` import) so unit tests and server modules can share it.
 *
 * Domain: a task may declare other tasks as blockers ("X is blocked by Y").
 * That is a directed edge X -> Y. A cycle exists iff there is already a
 * path from the proposed `dependsOnId` back to `taskId` through existing
 * edges. We DFS from `dependsOnId`.
 */

export class DependencyCycleError extends Error {
  constructor(
    public readonly taskId: string,
    public readonly dependsOnId: string,
  ) {
    super(`Adding ${dependsOnId} as a blocker of ${taskId} would create a cycle.`);
    this.name = 'DependencyCycleError';
  }
}

export function detectDependencyCycle(
  taskId: string,
  dependsOnId: string,
  edges: { taskId: string; dependsOnId: string }[],
): boolean {
  if (taskId === dependsOnId) return true;
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const arr = adj.get(e.taskId) ?? [];
    arr.push(e.dependsOnId);
    adj.set(e.taskId, arr);
  }
  const stack: string[] = [dependsOnId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === taskId) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of adj.get(node) ?? []) stack.push(next);
  }
  return false;
}
