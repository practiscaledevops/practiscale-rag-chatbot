import {it,expect,vi,beforeEach,afterEach} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {JobProgress} from '@/app/(app)/_components/JobProgress';

const m=vi.hoisted(()=>({progress:null as any,index:0,effects:[] as Array<()=>void|(()=>void)>,setters:[] as any[]}));
vi.mock('react',async original=>{const actual=await original<typeof import('react')>();return {...actual,useEffect:(effect:()=>void|(()=>void))=>m.effects.push(effect),useState:(initial:any)=>{const index=m.index++;const [value,set]=actual.useState(index===0&&m.progress?m.progress:initial);const setter=vi.fn(set);m.setters[index]=setter;return [value,setter];}};});
const partial=()=>({job:{id:'saved',title:'Call research',status:'partial',total_tasks:62,completed_tasks:62,failed_tasks:0,finished_at:'2026-12-10T00:00:00Z',result:{request:'Analyze the last 61 calls',deliverableError:'One selected call remains incomplete.',coverage:{complete:false,analyzedCalls:60,snapshotCalls:61,segmentSummary:{expected:150,verified:149,failed:1}}}},tasks:[]});
beforeEach(()=>{m.progress=partial();m.index=0;m.effects=[];m.setters=[];});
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
 expect(m.effects).toHaveLength(2);m.effects[1]();m.effects[1]();
 expect(completed).toHaveBeenCalledOnce();
 expect(completed).toHaveBeenCalledWith('Brief','Verified script','saved');
});

it('keeps the finished answer visible when no automatic attachment is configured',()=>{
 m.progress={...partial(),job:{...partial().job,status:'completed',result:{deliverable:'Verified script'}}};
 expect(render()).toContain('Verified script');
});
