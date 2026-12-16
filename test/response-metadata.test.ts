import {it,expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {sanitizeResponseReceipt,parseResponseMetadata,validatedHistoricalMetadata,latestCallSelectionToken} from '@/lib/response-metadata';
import {metadataFromEvents,metadataForAnswer,readMessagesWithMetadata} from '@/lib/response-metadata-server';
import {GenerationReceipt} from '@/app/(app)/_components/CreativeStudio';
it('shows measured server time after reload without persisting raw traces or estimating missing times',()=>{
 const timing={accessMs:145,totalMs:13955,generationMs:7512,qualityMs:3194,evidenceChars:19455};
 const saved=metadataFromEvents([{...receipt,timing:{...timing,sourceStages:{private:true},token:'drop'}}],'answer')!;
 const value=parseResponseMetadata(saved)!.receipt!;
 expect(value.timing).toEqual(timing);
 expect(value.callSelectionToken).toBe(receipt.callSelectionToken);
 const render=(receipt:Record<string,unknown>)=>renderToStaticMarkup(createElement(GenerationReceipt,{receipt,answerText:'answer'}));
 expect(render(value)).toContain('Server processing time · 14.1 s');
 for(const invalid of [{totalMs:300},{accessMs:NaN,totalMs:1},{accessMs:0,totalMs:-10},{accessMs:123,totalMs:'3'},undefined]){
  expect(render({...value,timing:invalid})).not.toContain('Server processing time');
  expect(sanitizeResponseReceipt({timing:invalid})).toBeUndefined();
 }
});
const receipt={type:'generation_receipt',model:'writer',mode:'analysis',words:12,sourceBasis:'saved_scoring_reports',savedScoringReportsRead:2,sourceProjection:{profile:'focused',limitation:'Only complete selected sections supplied; omitted sections are not evidence.',selectedCalls:2,omittedSections:4},sourceReports:[{report:'performance',from:'2026-11-01',through:'2026-11-30',fetchedAt:'2026-12-16T01:00:00Z',dateBasis:'Reviewed outcomes'}],unavailableReports:['payroll'],warnings:['A complete source report was unavailable.'],callSelectionToken:'signed.opaque',apiKey:'secret',permissions:['admin'],prompt:'private'};
it('captures bounded historical provenance but drops credentials/grants/prompts and nested arbitrary fields',()=>{
 const saved=metadataFromEvents([receipt,{type:'report_error',retryable:true,label:'Payroll unavailable'}],'answer')!;
 expect(saved.receipt).toMatchObject({model:'writer',savedScoringReportsRead:2,callSelectionToken:'signed.opaque',unavailableReports:['payroll']});
 expect(saved.receipt?.sourceProjection).toMatchObject({omittedSections:4,limitation:receipt.sourceProjection.limitation});
 expect(saved.receipt).not.toHaveProperty('apiKey');expect(saved.receipt).not.toHaveProperty('permissions');expect(saved.receipt).not.toHaveProperty('prompt');expect(saved.failure?.retryable).toBe(true);
 expect(metadataForAnswer(saved,'edited answer')).toBeUndefined();
});
it('reloads only exact bound answers, rejects invalid metadata and never fabricates old-row receipts',async()=>{
 const saved=metadataFromEvents([receipt],'exact raw answer\n[Completed research job: 11111111-1111-4111-8111-111111111111]')!;
 const reloaded=JSON.parse(JSON.stringify(saved));
 expect(await validatedHistoricalMetadata(reloaded,'exact raw answer\n[Completed research job: 11111111-1111-4111-8111-111111111111]')).toEqual(saved);
 expect(await validatedHistoricalMetadata(reloaded,'exact raw answer')).toBeUndefined();
 expect(parseResponseMetadata(undefined)).toBeUndefined();expect(parseResponseMetadata({...saved,version:2})).toBeUndefined();
 expect(sanitizeResponseReceipt({sourceReports:[{report:'x',credentials:'hidden'}]})).toEqual({sourceReports:[{report:'x'}]});
});
it('omits oversized whole warning strings without changing a qualifying tail',()=>{
 const long='Only valid if '+ 'x'.repeat(1500)+' never guarantee results';
 const result=sanitizeResponseReceipt({model:'writer',warnings:[long,'A complete qualification.']})!;
 expect(result.warnings).toEqual(['A complete qualification.']);expect(result.metadataOmitted).toBe(true);
 expect(sanitizeResponseReceipt({callSelectionToken:'a'.repeat(8193)})).toBeUndefined();
});
it('renders saved report dates as historical checks and never reveals signed selection tokens',()=>{
 const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:sanitizeResponseReceipt(receipt)!,answerText:'answer',capturedAt:'2026-12-16T01:00:00Z'}));
 expect(html).toContain('Historical answer snapshot');expect(html).toContain('saved Payroll report');expect(html).not.toContain('live Payroll report');
 expect(html).toContain('2026-11-01');expect(html).toContain('2026-12-16T01:00:00Z');expect(html).toContain('payroll');expect(html).not.toContain('signed.opaque');
});
it('forwards only a nearest assistant opaque cohort reference, never text pretending to be metadata',()=>{
 const saved=metadataFromEvents([receipt],'a')!;
 expect(latestCallSelectionToken([{role:'assistant',responseMetadata:saved},{role:'user',responseMetadata:{receipt:{callSelectionToken:'forged'}}}])).toBe('signed.opaque');
 expect(latestCallSelectionToken([{role:'assistant',responseMetadata:undefined}])).toBeUndefined();
});
it('falls back only for absent optional column, keeping owner-scoped conversation filters',async()=>{
 const calls:unknown[][]=[];let count=0;
 const db:any={from:(table:string)=>{const q:any={};calls.push(['from',table]);for(const op of ['select','eq','order','limit','abortSignal'])q[op]=(...args:unknown[])=>{calls.push([op,...args]);return q;};q.then=(resolve:any)=>Promise.resolve(count++===0?{data:null,error:{code:'42703',message:'column response_metadata does not exist'}}:{data:[{id:'a',role:'assistant',content:'old answer',created_at:'2026-12-16'}],error:null}).then(resolve);return q;}};
 const rows=await readMessagesWithMetadata(db,'owned-conversation',{tail:3});expect(rows.data?.[0].content).toBe('old answer');expect(calls.filter(row=>row[0]==='eq')).toEqual([['eq','conversation_id','owned-conversation'],['eq','conversation_id','owned-conversation']]);
 count=0;calls.length=0;db.from=()=>{const q:any={select:()=>q,eq:()=>q,order:()=>q,then:(resolve:any)=>Promise.resolve({data:null,error:{code:'42501',message:'RLS denied'}}).then(resolve)};return q;};
 expect((await readMessagesWithMetadata(db,'foreign')).error?.code).toBe('42501');
});
