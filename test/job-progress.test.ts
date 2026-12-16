import { expect, it } from 'vitest';
import { jobCompletionPercent, savedJobStatusLabel, savedReportsRead, scriptProgress, visibleJobTasks } from '@/lib/job-progress';

it('separates completed script counts from source coverage between worker windows',()=>{
  for(const status of ['running','queued']){
    expect(scriptProgress([{status,label:'3 of 10 scripts verified'}])).toEqual({label:'3 of 10 scripts verified',percent:30});
    expect(scriptProgress([{status,label:'Read 30 of 30 reports'}])).toBeUndefined();
    const label='1 of 5 scripts verified · 2 sections saved in ongoing scripts';
    expect(scriptProgress([{status:'running',label:'Reading'},{status,label}])).toEqual({label,percent:20});
  }
});

it('does not display a completed task queue as completed transcript analysis', () => {
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 0, snapshotCalls: 51})).toBe(0);
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 19, snapshotCalls: 51})).toBe(37);
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 51, snapshotCalls: 51})).toBe(100);
});

it('keeps running task progress and clamps invalid or empty coverage', () => {
  expect(jobCompletionPercent(false, 37)).toBe(37);
  expect(jobCompletionPercent(true, 100)).toBe(100);
  expect(jobCompletionPercent(true, 100, {analyzedCalls: 0, snapshotCalls: 0})).toBe(0);
  expect(jobCompletionPercent(false, Infinity)).toBe(0);
});

it('keeps the final active writer visible after 51 readers complete without mutating order',()=>{
  const tasks=Array.from({length:52},(_,idx)=>({idx,status:idx===51?'running':'completed',label:idx===51?'Verifying the script':'Reader'}));
  expect(visibleJobTasks(tasks)[0].label).toBe('Verifying the script');
  expect(visibleJobTasks(tasks)).toHaveLength(12);
  expect(tasks[0].idx).toBe(0);
});

it('shows a queued recovery before completed work while retaining call order within states',()=>{
  const tasks=[{idx:0,status:'completed'},{idx:2,status:'queued'},{idx:1,status:'queued'}];
  expect(visibleJobTasks(tasks).map(t=>t.idx)).toEqual([1,2,0]);
});

it('does not describe a stopped partial or failed job as completed or retrying',()=>{
  expect(savedJobStatusLabel('partial',{analyzedCalls:60,snapshotCalls:61})).toBe('Partial result saved — 60 of 61 calls fully analyzed');
  expect(savedJobStatusLabel('failed',{analyzedCalls:60,snapshotCalls:61})).toContain('Analysis stopped');
  expect(savedJobStatusLabel('canceled')).toBe('Analysis canceled');
  expect(savedJobStatusLabel('queued')).toContain('waiting for a worker');
});

it('counts reports actually loaded rather than requested batch sizes or successful task count',()=>{
 const tasks=[{phase:'saved_reports',status:'completed',callCount:20,reportsRead:19},{phase:'saved_reports',status:'completed',callCount:20},{phase:'saved_reports',status:'running',reportsRead:20},{phase:'compose',status:'completed',reportsRead:99}];
 expect(savedReportsRead(tasks)).toBe(19);
 expect(jobCompletionPercent(false,90,{basis:'saved_scoring_reports',reportsRead:19,selectedCalls:201})).toBe(9);
 expect(savedJobStatusLabel('partial',{basis:'saved_scoring_reports',reportsRead:200,selectedCalls:201})).toContain('200 of 201 saved Scoring reports read');
});
