import {it,expect,vi,beforeEach} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {isHistoricalAudit} from '@/lib/historical-audit';
import {HistoricalReport} from '@/app/(app)/_components/HistoricalReport';
it('routes the supplied exhaustive prompt while keeping ordinary coaching unchanged',()=>{expect(isHistoricalAudit('Analyze ALL available historical sales data. Include all calls and transcripts. Process in batches.')).toBe(true);expect(isHistoricalAudit('Coach Kate using this call')).toBe(false);});
it('renders A–H, full evidence download and partial coverage without a false completion label',()=>{const r={reports:Object.fromEntries('ABCDEFGH'.split('').map(k=>[k,[]])),coverage:{complete:false,analyzedCalls:5,snapshotCalls:2501,missingTranscripts:['m'],partialCallIds:['p'],failedCallIds:[]}};const html=renderToStaticMarkup(createElement(HistoricalReport,{result:r,jobId:'job'}));expect(html).toContain('Partial analysis');expect(html).toContain('5 of 2501');for(const letter of 'ABCDEFGH')expect(html).toContain('Report '+letter+':');expect(html).toContain('/api/jobs/job?download=json');});
it('does not present empty reports as findings when every call is incomplete',()=>{const html=renderToStaticMarkup(createElement(HistoricalReport,{result:{reports:{A:[]},statistics:{department:{closedCalls:0}},coverage:{complete:false,analyzedCalls:0,snapshotCalls:51,partialCallIds:Array(51).fill('pending'),segmentSummary:{expected:120,verified:0,failed:120,budgetDenied:120}}},jobId:'partial'}));expect(html).toContain('no calls fully analyzed');expect(html).toContain('Empty reports do not mean');expect(html).toContain('0 of 120 segments verified');expect(html).toContain('120 blocked by the previous request limit');expect(html).not.toContain('Report A:');expect(html).not.toContain('closedCalls');expect(html).toContain('/api/jobs/partial?download=json');});
const m=vi.hoisted(()=>({profile:vi.fn(),historical:vi.fn(),legacy:vi.fn(),cap:vi.fn()}));
vi.mock('@/lib/admin',()=>({getSessionProfile:m.profile}));vi.mock('@/lib/access',()=>({accessFromProfile:(p:any)=>p,hasCapability:m.cap}));
vi.mock('@/lib/brain',()=>({brainHistoricalAudit:m.historical,brainStartAudit:m.legacy,BrainRequestError:class extends Error{status=500}}));vi.mock('@/lib/ratelimit',()=>({rateLimit:()=>null}));vi.mock('@/lib/demo/mode',()=>({isDemo:()=>false}));vi.mock('@/lib/supabase-server',()=>({createSupabaseServerClient:async()=>({auth:{getSession:async()=>({data:{session:{access_token:'verified-session'}}})}})}));
import {POST} from '@/app/api/jobs/route';
const req=(over:Record<string,unknown>={})=>new Request('http://localhost/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'Analyze all available historical sales calls in batches.',...over})});
beforeEach(()=>{vi.clearAllMocks();m.profile.mockResolvedValue({userId:'ceo'});m.cap.mockReturnValue(true);m.historical.mockResolvedValue({preview:{calls:2501}});});
it('forwards the actual session and safe preview without starting the legacy paid audit',async()=>{expect((await POST(req())).status).toBe(200);expect(m.historical.mock.calls[0][1]).toMatchObject({action:'preview'});expect(m.historical.mock.calls[0][2]).toBe('verified-session');expect(m.legacy).not.toHaveBeenCalled();});
it('forwards an explicit total budget and stable request ID',async()=>{await POST(req({action:'start',maxBudgetUsd:5,requestId:'b67c0cf0-1530-4a16-bef1-b945bf3fc402'}));expect(m.historical.mock.calls[0][1]).toMatchObject({action:'start',maxBudgetUsd:5,requestId:'b67c0cf0-1530-4a16-bef1-b945bf3fc402'});});
it('forwards automatic workload allocation without inventing a client spend cap',async()=>{const response=await POST(req({action:'start',budgetMode:'automatic',requestId:'b67c0cf0-1530-4a16-bef1-b945bf3fc402'}));expect(response.status).toBe(200);expect(m.historical.mock.calls[0][1]).toEqual({action:'start',budgetMode:'automatic',maxBudgetUsd:undefined,requestId:'b67c0cf0-1530-4a16-bef1-b945bf3fc402'});});
it('keeps transcript permissions on automatic starts',async()=>{m.cap.mockImplementation((_profile:unknown,capability:string)=>capability!=='data.transcript');expect((await POST(req({action:'start',budgetMode:'automatic',requestId:'b67c0cf0-1530-4a16-bef1-b945bf3fc402'}))).status).toBe(403);expect(m.historical).not.toHaveBeenCalled();});
it('denies callers without audit capability',async()=>{m.cap.mockReturnValue(false);expect((await POST(req())).status).toBe(403);expect(m.historical).not.toHaveBeenCalled();});

import {isCallResearchJob} from '@/lib/historical-audit';
it('preserves scoped creative call research without turning an ordinary script brief into an audit',()=>{expect(isCallResearchJob('Analyze all Assisted Living calls by Kate Melody and create a video script')).toBe(true);expect(isCallResearchJob('Write all ten video scripts. Do not analyze any calls.')).toBe(false);expect(isCallResearchJob('Analyze the latest 30 high ticket calls and create a video')).toBe(true);});

it('routes company-wide 11-call and latest 1000-call research with the verified user session',async()=>{
 for(const query of ['Analyse the last 11 company-wide low-ticket calls and write a short coaching plan. Use verified recording times only.','Analyze the latest 1000 company-wide calls and write a coaching plan']){
  expect(isCallResearchJob(query)).toBe(true);
  expect((await POST(req({query,action:'preview'}))).status).toBe(200);
 }
 expect(m.historical).toHaveBeenCalledTimes(2);expect(m.legacy).not.toHaveBeenCalled();
 for(const call of m.historical.mock.calls)expect(call[2]).toBe('verified-session');
});

it('trusts the explicit job protocol instead of text classification and preserves follow-up history',async()=>{
 const history=[{role:'user',content:'Analyze my last 30 calls and write a 5 minute video'},{role:'assistant',content:'Which consultant?'},{role:'user',content:'Use all Assisted Living calls by Kate Melody on December 8 instead. Keep the video.'}];
 const requestId='b67c0cf0-1530-4a16-bef1-b945bf3fc402';
 expect((await POST(req({query:'Use those instead',action:'start',requestId,history}))).status).toBe(200);
 expect(m.historical.mock.calls[0][1]).toMatchObject({action:'start',requestId,history});
 expect(m.historical.mock.calls[0][2]).toBe('verified-session');expect(m.legacy).not.toHaveBeenCalled();
});

it('also forwards the current session when a genuine legacy audit takes the older route',async()=>{
 m.legacy.mockResolvedValue({id:'legacy',title:'Audit'});
 expect((await POST(req({query:'Audit yesterday’s calls'}))).status).toBe(201);
 expect(m.legacy).toHaveBeenCalledWith('Audit yesterday’s calls',undefined,undefined,'verified-session');
});
