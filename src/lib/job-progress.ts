/** A finished task queue can still contain unreviewed calls. Show coverage,
 * rather than a false 100% completion bar, when a research result supplies it. */
export interface JobCoverage {analyzedCalls?:number;snapshotCalls?:number;basis?:string;selectedCalls?:number;reportsRead?:number}
/** Script composition can remain queued between worker windows. Reading all
 * source reports alone is not the same as finishing the requested scripts. */
export function scriptProgress(tasks: readonly {label:string;status:string}[]) {
  const pattern=/^(\d+) of (\d+) scripts verified(?: · \d+ sections? saved in ongoing scripts)?$/;
  const match=tasks.find(t=>(t.status==='running'||t.status==='queued')&&pattern.test(t.label))?.label.match(pattern);
  if(!match || Number(match[2])<1 || Number(match[1])>Number(match[2]))return;
  return {label:match[0],percent:Math.round(Number(match[1])/Number(match[2])*100)};
}
export function jobCompletionPercent(finished: boolean, taskPercent: number, coverage?: JobCoverage): number {
  const saved=coverage?.basis==='saved_scoring_reports';
  const percent = (finished||saved) && coverage
    ? (saved?coverage.reportsRead??0:coverage.analyzedCalls??0) / Math.max(1,saved?coverage.selectedCalls??0:coverage.snapshotCalls??0) * 100
    : finished ? 100 : taskPercent;
  return Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 0;
}

/** Keep the working writer/reviewer visible after dozens of readers finish. */
export function visibleJobTasks<T extends {idx:number;status:string}>(tasks:readonly T[],limit=12):T[]{
  const order:Record<string,number>={running:0,failed:1,queued:2,completed:3};
  return [...tasks].sort((a,b)=>(order[a.status]??2)-(order[b.status]??2)||a.idx-b.idx).slice(0,Math.max(0,limit));
}

export function savedJobStatusLabel(status:string,coverage?:JobCoverage,totalCalls?:number):string {
  const counts=coverage?.basis==='saved_scoring_reports'?` — ${coverage.reportsRead??0} of ${coverage.selectedCalls??0} saved Scoring reports read`:coverage?` — ${coverage.analyzedCalls} of ${coverage.snapshotCalls} calls fully analyzed`:'';
  if(status==='partial')return 'Partial result saved'+counts;
  if(status==='failed')return 'Analysis stopped'+counts;
  if(status==='canceled')return 'Analysis canceled'+counts;
  if(status==='completed')return coverage?'Completed'+counts:`Completed — ${totalCalls??'?'} calls analyzed`;
  return status==='queued'?'Queued — waiting for a worker':'Processing saved tasks';
}

/** Count actual reports loaded, never requested calls in a successful task. */
export function savedReportsRead(tasks:readonly {phase?:string;status:string;reportsRead?:number}[]):number{
  return tasks.reduce((sum,task)=>sum+(task.phase==='saved_reports'&&task.status==='completed'&&Number.isInteger(task.reportsRead)&&typeof task.reportsRead==='number'&&task.reportsRead>=0?task.reportsRead:0),0);
}
