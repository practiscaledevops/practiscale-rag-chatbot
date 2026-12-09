/** A finished task queue can still contain unreviewed calls. Show coverage,
 * rather than a false 100% completion bar, when a research result supplies it. */
export function jobCompletionPercent(finished: boolean, taskPercent: number, coverage?: { analyzedCalls: number; snapshotCalls: number }): number {
  const percent = finished && coverage
    ? coverage.analyzedCalls / Math.max(1, coverage.snapshotCalls) * 100
    : finished ? 100 : taskPercent;
  return Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 0;
}
