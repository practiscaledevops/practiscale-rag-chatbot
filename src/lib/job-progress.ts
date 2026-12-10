/** A finished task queue can still contain unreviewed calls. Show coverage,
 * rather than a false 100% completion bar, when a research result supplies it. */
export function jobCompletionPercent(finished: boolean, taskPercent: number, coverage?: { analyzedCalls: number; snapshotCalls: number }): number {
  const percent = finished && coverage
    ? coverage.analyzedCalls / Math.max(1, coverage.snapshotCalls) * 100
    : finished ? 100 : taskPercent;
  return Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 0;
}

/** Keep the working writer/reviewer visible after dozens of readers finish. */
export function visibleJobTasks<T extends {idx:number;status:string}>(tasks:readonly T[],limit=12):T[]{
  const order:Record<string,number>={running:0,failed:1,queued:2,completed:3};
  return [...tasks].sort((a,b)=>(order[a.status]??2)-(order[b.status]??2)||a.idx-b.idx).slice(0,Math.max(0,limit));
}

export function savedJobStatusLabel(status:string,coverage?:{analyzedCalls:number;snapshotCalls:number},totalCalls?:number):string {
  const counts=coverage?` — ${coverage.analyzedCalls} of ${coverage.snapshotCalls} calls fully analyzed`:'';
  if(status==='partial')return 'Partial result saved'+counts;
  if(status==='failed')return 'Analysis stopped'+counts;
  if(status==='canceled')return 'Analysis canceled'+counts;
  if(status==='completed')return coverage?'Completed'+counts:`Completed — ${totalCalls??'?'} calls analyzed`;
  return status==='queued'?'Queued — waiting for a worker':'Processing saved tasks';
}
