import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {HistoricalReport} from '@/app/(app)/_components/HistoricalReport';
import {JobProgress} from '@/app/(app)/_components/JobProgress';

const m=vi.hoisted(()=>({progress:null as any,index:0,effects:[] as Array<()=>void|(()=>void)>,setters:[] as any[],portals:[] as any[],refs:[] as any[],refIndex:0}));
vi.mock('react',async original=>{const actual=await original<typeof import('react')>();return {...actual,useRef:(initial:any)=>{const index=m.refIndex++;const ref=actual.useRef(initial);return m.refs[index]??=ref;},useEffect:(effect:()=>void|(()=>void))=>m.effects.push(effect),useState:(initial:any)=>{const index=m.index++;const [value,set]=actual.useState(index===0&&m.progress?m.progress:initial);const setter=vi.fn(set);m.setters[index]=setter;return [value,setter];}};});
vi.mock('react-dom',async original=>({...await original<typeof import('react-dom')>(),createPortal:(element:any)=>{m.portals.push(element);return null;}}));
const partial=()=>({job:{id:'saved',title:'Call research',status:'partial',total_tasks:62,completed_tasks:62,failed_tasks:0,finished_at:'2026-12-10T00:00:00Z',result:{request:'Analyze the last 61 calls',deliverableError:'One selected call remains incomplete.',coverage:{complete:false,analyzedCalls:60,snapshotCalls:61,segmentSummary:{expected:150,verified:149,failed:1}}}},tasks:[]});
beforeEach(()=>{m.progress=partial();m.index=0;m.effects=[];m.setters=[];m.portals=[];m.refs=[];m.refIndex=0;});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
const render=()=>renderToStaticMarkup(createElement(JobProgress,{jobId:'saved',title:'Call research',onRetry:vi.fn()}));

it('labels terminal partial work honestly and makes full reports an explicit action',()=>{
 const html=render();
 expect(html).toContain('Partial result saved — 60 of 61 calls fully analyzed');
 expect(html).toContain('not currently running');
 expect(html).toContain('Check saved status');
 expect(html).toContain('Show saved analysis details');
 expect(html).toContain('Start a new analysis');
 expect(html).toContain('does not resume its checkpoints');
 expect(html).not.toContain('Report A:');
 expect(html).not.toContain('Retry analysis with automatic processing');
});

it('stops polling a partial job and never starts paid recovery or loads full details automatically',async()=>{
 vi.useFakeTimers();const fetcher=vi.fn().mockResolvedValue(Response.json(partial()));vi.stubGlobal('fetch',fetcher);
 render();m.effects[0]();await vi.advanceTimersByTimeAsync(12000);
 expect(fetcher).toHaveBeenCalledTimes(1);
 expect(fetcher.mock.calls[0][0]).toBe('/api/jobs/saved');
 expect(fetcher.mock.calls[0][1].method).toBeUndefined();
});

it('does not let an abandoned poll overwrite another job after cleanup',async()=>{
 let resolve!:(response:Response)=>void;const fetcher=vi.fn().mockImplementation(()=>new Promise<Response>(done=>{resolve=done;}));vi.stubGlobal('fetch',fetcher);
 render();const cleanup=m.effects[0]();if(typeof cleanup==='function')cleanup();
 resolve(Response.json(partial()));await new Promise(done=>setTimeout(done,0));
 expect(m.setters[0]).not.toHaveBeenCalled();
 expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
});

it('shows Stop only for an active job and attaches a completed deliverable once',()=>{
 m.progress={...partial(),job:{...partial().job,status:'running'}};
 expect(render()).toContain('Stop agent');
 m.index=0;m.effects=[];m.progress={...partial(),job:{...partial().job,status:'completed',result:{request:'Brief',deliverable:'Verified script'}}};
 const completed=vi.fn();
 const html=renderToStaticMarkup(createElement(JobProgress,{jobId:'saved',title:'Call research',onCompleted:completed,onUseResult:vi.fn()}));
 expect(html).toContain('Completed result is available in this chat');
 expect(html).not.toContain('Verified script');
 expect(html).not.toContain('Continue with this result in chat');
 expect(html).toContain('Show saved analysis details');
 expect(m.effects).toHaveLength(3);m.effects[2]();m.effects[2]();
 expect(completed).toHaveBeenCalledOnce();
 expect(completed).toHaveBeenCalledWith('Brief','Verified script','saved');
});

it('keeps the finished answer visible when no automatic attachment is configured',()=>{
 m.progress={...partial(),job:{...partial().job,status:'completed',result:{deliverable:'Verified script'}}};
 expect(render()).toContain('Verified script');
});

it('uses actual report coverage for 201 selected calls, without claiming transcripts were reanalyzed',()=>{
 m.progress={...partial(),job:{...partial().job,status:'running',evidenceMode:'saved_scoring',selectedCallCount:201,result:null},tasks:[{idx:0,status:'completed',phase:'saved_reports',callCount:20,reportsRead:19,label:'Read saved reports'},{idx:1,status:'running',phase:'saved_reports',callCount:20,label:'Reading saved reports'}]};
 const html=render();
 expect(html).toContain('19 of 201 saved Scoring reports read');
 expect(html).toContain('aria-label="Saved Scoring reports read"');
 expect(html).toContain('width:9%');
 expect(html).not.toContain('calls fully analyzed');
 expect(html).not.toContain('transcript segments verified');
});

it('portals one compact status from the same polling instance and keeps Stop connected to the exact job',async()=>{
 m.progress={...partial(),job:{...partial().job,status:'running',evidenceMode:'saved_scoring',selectedCallCount:201,result:null},tasks:[{idx:0,status:'running',phase:'saved_reports',label:'Loading saved reports'}]};
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json(m.progress)).mockResolvedValueOnce(Response.json({job:{id:'saved',status:'canceled'}}));vi.stubGlobal('fetch',fetcher);
 renderToStaticMarkup(createElement(JobProgress,{jobId:'saved',title:'Saved reports',compactTarget:{} as HTMLElement}));
 expect(m.portals).toHaveLength(1);expect(m.portals[0].props['aria-label']).toBe('Agents live status');
 const cleanup=m.effects[0]();await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1));
 const stop=m.portals[0].props.children.find((child:any)=>child?.type==='button');await stop.props.onClick();
 await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
 expect(fetcher.mock.calls[1][0]).toBe('/api/jobs/saved/cancel');expect(fetcher.mock.calls[1][1].method).toBe('POST');
 if(typeof cleanup==='function')cleanup();
});

it('does not put completed or nonselected background jobs in the compact live status',()=>{
 renderToStaticMarkup(createElement(JobProgress,{jobId:'saved',title:'Finished',compactTarget:{} as HTMLElement}));expect(m.portals).toHaveLength(0);
 m.index=0;m.progress={...partial(),job:{...partial().job,status:'running'}};
 renderToStaticMarkup(createElement(JobProgress,{jobId:'saved',title:'Other active work',compactTarget:{} as HTMLElement,compactEligible:false}));expect(m.portals).toHaveLength(0);
});

it('saved report audit details do not invent empty transcript-based Reports A–H',()=>{
 const html=renderToStaticMarkup(createElement(HistoricalReport,{jobId:'saved',result:{coverage:{basis:'saved_scoring_reports',selectedCalls:201,reportsRead:200,complete:false,missingReportCallIds:['missing']},sourceReportJudgments:{basis:'Existing QA judgments'},qualifications:['One report unavailable']}}));
 expect(html).toContain('200 of 201 saved Scoring reports read');expect(html).toContain('existing analysis');
 expect(html).toContain('does not create new transcript-based Reports A–H');expect(html).not.toContain('Report A:');expect(html).not.toContain('calls fully analyzed');
});

it('emits a corrected deliverable from the same mounted job once per content revision',()=>{
 m.progress={...partial(),job:{...partial().job,status:'completed',result:{request:'Brief',deliverable:'First saved result'}}};const completed=vi.fn();
 const props={jobId:'saved',title:'Research',onCompleted:completed};renderToStaticMarkup(createElement(JobProgress,props));m.effects[2]();expect(completed).toHaveBeenCalledTimes(1);
 m.index=0;m.refIndex=0;m.effects=[];m.progress={...m.progress,job:{...m.progress.job,result:{request:'Brief',deliverable:'Corrected saved result'}}};renderToStaticMarkup(createElement(JobProgress,props));m.effects[2]();m.effects[2]();
 expect(completed).toHaveBeenCalledTimes(2);expect(completed).toHaveBeenLastCalledWith('Brief','Corrected saved result','saved');
});
