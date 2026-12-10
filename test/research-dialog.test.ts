import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HistoricalAuditDialog } from '@/app/(app)/_components/HistoricalAuditDialog';

const effects=vi.hoisted(()=>[] as Array<()=>void|(()=>void)>);
vi.mock('react',async original=>({...await original<typeof import('react')>(),useEffect:(effect:()=>void|(()=>void))=>{effects.push(effect);}}));
beforeEach(()=>effects.splice(0));
afterEach(()=>vi.unstubAllGlobals());

it('prepares an authorized analysis without a spend form or extra approval', () => {
 const html=renderToStaticMarkup(createElement(HistoricalAuditDialog,{query:'Analyze the last 51 calls and write a video',timeZone:'Asia/Karachi',onClose:()=>{},onStarted:()=>{}}));
 expect(html).toContain('Preparing your call analysis');
 expect(html).toContain('You can keep chatting while this runs.');
 expect(html).not.toContain('spending settings');
 expect(html).not.toContain('No GHL');
 expect(html).toContain('role="status"');
 expect(html).not.toContain('<form');
 expect(html).not.toContain('audit-budget');
 expect(html).not.toContain('Start analysis');
 expect(html).not.toContain('aria-modal');
 expect(html).not.toContain('fixed inset-0');
});

it('uses the persisted request id after a remount rather than creating a paid duplicate',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({preview:{calls:51}})).mockResolvedValueOnce(Response.json({job:{id:'existing',title:'Saved'}}));
 vi.stubGlobal('fetch',fetcher);
 const requestId='c9d45c54-5372-466c-8a7f-89a24c4b99d2';
 renderToStaticMarkup(createElement(HistoricalAuditDialog,{query:'Analyze 51 calls',timeZone:undefined,requestId,conversationId:'chat',originTurnId:'turn',history:[{role:'user',content:'Original 5 minute script brief'},{role:'user',content:'Use Kate Assisted Living December8 instead'}],onClose:()=>{},onStarted:()=>{}}));
 effects[0]();await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
 expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({requestId,conversationId:'chat',originTurnId:'turn',history:[{role:'user',content:'Original 5 minute script brief'},{role:'user',content:'Use Kate Assisted Living December8 instead'}]});
});

function mount(onStarted=vi.fn()) {
 renderToStaticMarkup(createElement(HistoricalAuditDialog,{query:'Analyze the last 51 calls and write a video',timeZone:'Asia/Karachi',onClose:()=>{},onStarted}));
 return {effect:effects[0],onStarted};
}

it('automatically starts the authorized selection once without a client budget cap',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({preview:{calls:51,workflow:'call_research'}})).mockResolvedValueOnce(Response.json({job:{id:'saved',title:'Call research'}}));
 vi.stubGlobal('fetch',fetcher);
 const {effect,onStarted}=mount();effect();
 await vi.waitFor(()=>expect(onStarted).toHaveBeenCalledWith({id:'saved',title:'Call research'}));
 expect(fetcher).toHaveBeenCalledTimes(2);
 const body=JSON.parse(fetcher.mock.calls[1][1].body);
 expect(body).toMatchObject({action:'start',budgetMode:'automatic',timeZone:'Asia/Karachi',query:'Analyze the last 51 calls and write a video'});
 expect(body.requestId).toMatch(/^[a-f0-9-]{36}$/);
 expect(body).not.toHaveProperty('maxBudgetUsd');
});

it('recovers a lost start response automatically with the same idempotency ID',async()=>{
 vi.useFakeTimers();
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({preview:{calls:51}})).mockRejectedValueOnce(TypeError('Response interrupted')).mockResolvedValueOnce(Response.json({job:{id:'existing',title:'Saved research'}}));
 vi.stubGlobal('fetch',fetcher);
 const {effect,onStarted}=mount();effect();
 await vi.advanceTimersByTimeAsync(1000);
 expect(onStarted).toHaveBeenCalledWith({id:'existing',title:'Saved research'});
 expect(JSON.parse(fetcher.mock.calls[1][1].body).requestId).toBe(JSON.parse(fetcher.mock.calls[2][1].body).requestId);
 vi.useRealTimers();
});

it('does not start a denied, empty or superseded selection',async()=>{
 for(const previewResponse of [Response.json({error:'Transcript access denied'},{status:403}),Response.json({preview:{calls:0}})]){
  effects.splice(0);const fetcher=vi.fn().mockResolvedValue(previewResponse);vi.stubGlobal('fetch',fetcher);
  const {effect,onStarted}=mount();effect();await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1));await new Promise(resolve=>setTimeout(resolve,0));
  expect(onStarted).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledTimes(1);
 }
 effects.splice(0);let resolvePreview!:(response:Response)=>void;
 const fetcher=vi.fn().mockImplementation(()=>new Promise<Response>(resolve=>{resolvePreview=resolve;}));vi.stubGlobal('fetch',fetcher);
 const {effect,onStarted}=mount();const cleanup=effect();if(typeof cleanup==='function')cleanup();resolvePreview(Response.json({preview:{calls:51}}));await new Promise(resolve=>setTimeout(resolve,0));
 expect(fetcher).toHaveBeenCalledTimes(1);expect(onStarted).not.toHaveBeenCalled();
});
