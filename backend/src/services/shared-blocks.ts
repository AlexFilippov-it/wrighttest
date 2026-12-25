export type SharedBlockCheckUsage = { id: string; name: string; updatedAt: Date; steps: unknown };

export function countSharedBlockUsages(checks: SharedBlockCheckUsage[], blockId: string) {
  const usages = checks.flatMap((check) => {
    if (!Array.isArray(check.steps)) return [];
    const insertions = check.steps.filter((step) => step && typeof step === 'object' &&
      (step as { action?: unknown }).action === 'sharedBlockRef' &&
      (step as { sharedBlockId?: unknown }).sharedBlockId === blockId).length;
    return insertions ? [{ id: check.id, name: check.name, updatedAt: check.updatedAt, insertions }] : [];
  });
  return { checks: usages, usageCount: usages.length, insertionCount: usages.reduce((count, usage) => count + usage.insertions, 0) };
}

export function expandSharedBlockReferences(
  sourceSteps: Array<Record<string, unknown>>,
  blocks: Array<{ id: string; name: string; version: number; steps: unknown }>
) {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const steps: unknown[] = [];
  const groups: Array<{ blockId: string; name: string; version: number; startIndex: number; stepCount: number; instanceId?: string; instanceIndex: number }> = [];
  const instanceCounts = new Map<string, number>();
  for (const step of sourceSteps) {
    if (step.action !== 'sharedBlockRef') { steps.push(step); continue; }
    const block = typeof step.sharedBlockId === 'string' ? byId.get(step.sharedBlockId) : undefined;
    if (!block) throw new Error('A referenced Shared Block is missing or belongs to another project.');
    const blockSteps = Array.isArray(block.steps) ? block.steps : [];
    if (blockSteps.some((child) => child && typeof child === 'object' && (child as { action?: unknown }).action === 'sharedBlockRef')) {
      throw new Error('Nested Shared Block references are not supported.');
    }
    const instanceIndex = (instanceCounts.get(block.id) ?? 0) + 1;
    instanceCounts.set(block.id, instanceIndex);
    groups.push({
      blockId: block.id,
      name: block.name,
      version: block.version,
      startIndex: steps.length,
      stepCount: blockSteps.length,
      ...(typeof step.stepInstanceId === 'string' ? { instanceId: step.stepInstanceId } : {}),
      instanceIndex
    });
    steps.push(...blockSteps);
  }
  return { steps, groups };
}
