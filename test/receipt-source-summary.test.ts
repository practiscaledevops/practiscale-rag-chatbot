import {expect,it} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {receiptSourceSummary} from '@/lib/receipt-source-summary';
import {sanitizeResponseReceipt} from '@/lib/response-metadata';
import {GenerationReceipt} from '@/app/(app)/_components/CreativeStudio';
const render=(receipt:Record<string,unknown>,capturedAt?:string)=>renderToStaticMarkup(createElement(GenerationReceipt,{receipt,answerText:'A complete useful answer.',capturedAt}));
it('distinguishes drafting and conversation recall from external lookups',()=>{
 expect(render({sourceBasis:'conversation_draft',evidenceDocuments:0})).toContain('Draft from this chat');
 expect(render({sourceBasis:'creative_brief',evidenceDocuments:0})).toContain('Original work from your brief');
 expect(render({sourceBasis:'conversation_draft',evidenceDocuments:2})).toContain('2 source documents');
 expect(render({evidenceDocuments:0})).toContain('0 source documents');
});
it('keeps the writing method separate from the actual reference versions on live and saved answers',()=>{
 const receipt={writingFramework:{ref:'CON-016',version:1},sourceGuides:[
  {ref:'GRO-001',version:2,content:'private'},{ref:'GRO-002',version:1},
  {ref:'GRO-001',version:3},{ref:'PI-001',version:1},{ref:'GEN-022',version:2},
  {ref:'invalid',version:2},{ref:'GEN-009',version:-1}]};
 const stored=sanitizeResponseReceipt(receipt)!;
 expect(JSON.stringify(stored)).not.toMatch(/private|invalid|GEN-009/);
 for(const r of [receipt,stored])expect(render(r)).toContain('writing framework CON-016 v1 · reference material GRO-001 v2, GRO-002 v1, PI-001 v1 +1 more');
});
it('shows an explicit Scoring count, selection and omitted-section caveat without deriving calls from chunks',()=>{
 const receipt={model:'writer',sourceBasis:'saved_scoring_reports',savedScoringReportsRead:10,evidenceDocuments:2,evidenceChunks:300,callSelectionMode:'same_membership_current_facts',sourceProjection:{omittedSections:12},callSelectionToken:'private.signed-token',callIds:['12345678-1111-4111-8111-111111111111']};
 expect(receiptSourceSummary(receipt)).toBe('Sources: 10 saved Scoring reports read · same calls, data rechecked · some report sections omitted');
 const html=render(receipt);expect(html).not.toContain('private.signed-token');expect(html).not.toContain('12345678-1111');expect(html).not.toContain('300 calls');expect(html).not.toContain('verified calls');
});
it('keeps historical and partial coverage explicit, and does not invent counts from absent or invalid fields',()=>{
 expect(receiptSourceSummary({sourceBasis:'saved_scoring_reports',coverage:{reportsRead:7,selectedCalls:10,complete:false}},true)).toBe('Saved sources: 7/10 saved Scoring reports read · partial source coverage');
 expect(receiptSourceSummary({sourceBasis:'saved_scoring_reports',savedScoringReportsRead:NaN,evidenceChunks:88})).toBe('Sources: saved Scoring reports');
 expect(receiptSourceSummary({sourceBasis:'saved_scoring_reports',savedScoringReportsRead:0,evidenceChunks:88})).toBe('Sources: 0 saved Scoring reports read');
 expect(receiptSourceSummary({evidenceDocuments:10,evidenceChunks:500,faithfulness:'Citation IDs checked'})).toBeNull();
 expect(receiptSourceSummary({callSelectionMode:'fresh_latest'},true)).toContain('fresh selection for that answer');
});
it('lists actual Payroll report names and unavailable sources while keeping full dates and warnings in details',()=>{
 const html=render({model:'none',sourceReports:[{report:'performance',from:'2026-11-01',through:'2026-11-30',fetchedAt:'2026-12-16T01:00:00Z'},{report:'payroll'}],unavailableReports:['attendance'],warnings:['Calculated payroll is not confirmation of cash paid.']},'2026-12-16T01:01:00Z');
 expect(html).toContain('Saved sources: Sales Payroll: sales performance, calculated payroll · unavailable: attendance');
 expect(html).toContain('2026-11-01 through 2026-11-30');expect(html).toContain('Calculated payroll is not confirmation of cash paid.');expect(html).toContain('Historical answer snapshot');
});
it('uses a wrapping read-only note with native keyboard-accessible details and no new live/progress announcements',()=>{
 const html=render({sourceBasis:'saved_scoring_reports',savedScoringReportsRead:2,model:'writer'});
 expect(html).toContain('role="note"');expect(html).toContain('aria-label="Answer source summary"');expect(html).toContain('min-w-0 break-words');
 expect(html.indexOf('Answer source summary')).toBeLessThan(html.indexOf('<details'));expect(html).toContain('<summary');
 expect(html).not.toContain('whitespace-nowrap');expect(html).not.toContain('role="status"');expect(html).not.toContain('aria-live=');
 const pending=render({mode:'background workflow',sourceBasis:'saved_scoring_reports',savedScoringReportsRead:0});expect(pending).not.toContain('Answer source summary');
});
it('uses visible text when a contradictory zero word receipt accompanies a nonempty answer',()=>{
 const html=render({model:'none',words:0});expect(html).toContain('4 words');expect(html).not.toContain('0 words');
});
import {sanitizeResponseReceipt as savedFrameworkReceipt} from '@/lib/response-metadata';
it('keeps the selected writing framework and version, excluding the source body, on reload',()=>{
 const raw={writingFramework:{ref:'GEN-019',version:2,context:'sensitive full text'}};
 const saved=savedFrameworkReceipt(raw);
 expect(saved).toEqual({writingFramework:{ref:'GEN-019',version:2}});
 expect(receiptSourceSummary(saved!,true)).toContain('writing framework GEN-019 v2');
 expect(receiptSourceSummary(raw)).toContain('writing framework GEN-019 v2');
 expect(receiptSourceSummary({writingFramework:{ref:'secret',version:1}})).toBeNull();
});
