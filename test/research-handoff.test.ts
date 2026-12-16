import {it, expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {GenerationReceipt} from '@/app/(app)/_components/CreativeStudio';

it('labels a follow-up about counting rules without implying another data query',()=>{
 const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{mode:'Report explanation',model:'none',evidenceDocuments:0}}));
 expect(html).toContain('Previous comparison · Counting rules only · No new records read');
 expect(html).not.toContain('0 source documents');
});
it('labels a single playbook citation in the singular',()=>{
 const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{model:'writer',words:54,evidenceDocuments:1}}));
 expect(html).toContain('54 words · 1 source document');
 expect(html).not.toContain('1 source documents');
});

it('distinguishes an unstarted research workflow from a completed zero-source answer', () => {
  const html = renderToStaticMarkup(createElement(GenerationReceipt, {receipt:{mode:'background workflow',model:'none'}}));
  expect(html).toContain('saved workflow');
  expect(html).toContain('authorized company records');
  expect(html).not.toContain('set a model-spend limit');
  expect(html).not.toContain('0 words');
  expect(html).not.toContain('0 source documents');
});

it('keeps completed answer details and warnings available', () => {
  const html = renderToStaticMarkup(createElement(GenerationReceipt, {receipt:{mode:'research_analyst',model:'gpt-6.1-sol',words:180,evidenceDocuments:30,warnings:['One transcript unavailable']}}));
  expect(html).toContain('180 words');
  expect(html).toContain('30 source documents');
  expect(html).toContain('One transcript unavailable');
  expect(html).not.toContain('Selected writer:');
  expect(html).not.toContain('Verification model:');
});

it('discloses the selected writer, actual quality repair and separate verification model', () => {
  const html = renderToStaticMarkup(createElement(GenerationReceipt, {receipt:{mode:'copywriter',model:'repair-writer',requestedModel:'selected-writer',repairModel:'repair-writer',verificationUsage:{model:'independent-judge'},words:240}}));
  expect(html).toContain('Model: repair-writer');
  expect(html).toContain('Selected writer: selected-writer; quality repair: repair-writer.');
  expect(html).toContain('Verification model: independent-judge.');
  expect(html).toContain('240 words');
});

it('distinguishes live Payroll reports from indexed documents and retains source dates and unavailable reports', () => {
  const html = renderToStaticMarkup(createElement(GenerationReceipt, {receipt:{mode:'analysis',model:'writer',evidenceDocuments:0,evidenceChunks:0,sourceReports:[{report:'performance',from:'2026-11-01',through:'2026-11-30',fetchedAt:'2026-12-10T00:00:00Z',dateBasis:'Reviewed booking outcomes'},{report:'payroll',from:'2026-11-01',through:'2026-11-30',fetchedAt:'2026-12-10T00:01:00Z',dateBasis:'Whole Payroll month'}],unavailableReports:['attendance']}}));
  expect(html).toContain('0 source documents');
  expect(html).toContain('2 live Payroll reports');
  expect(html).toContain('separate from indexed source documents');
  expect(html).toContain('2026-11-01 through 2026-11-30');
  expect(html).toContain('2026-12-10T00:01:00Z');
  expect(html).toContain('Reviewed booking outcomes');
  expect(html).toContain('Unavailable reports: attendance.');
  expect(html).not.toContain('2 source documents');
});

it('attributes saved Scoring reports instead of claiming new transcript verification',()=>{
 const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{mode:'background workflow',evidenceMode:'saved_scoring'}}));
 expect(html).toContain('saved Scoring reports');expect(html).toContain('existing analysis');expect(html).not.toContain('transcripts');
});

const knownProjection='Focused whole-section projection: every selected call retains complete available summaries, root-cause/blocker judgments, buying journey, missed opportunities and coaching sections. Phase scorecards, all-fixes lists and strengths are omitted only for this focused task. Do not claim exhaustive full-report analysis or cite omitted sections. QA judgments are source-reported interpretations, not independently verified buyer beliefs or causes.';
it('explains known focused Scoring coverage in human terms without losing omitted-section or QA limitations',()=>{
 for(const capturedAt of [undefined,'2026-12-16T01:00:00Z']){
  const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{model:'writer',sourceProjection:{profile:'focused_concerns_coaching',limitation:knownProjection},callSelectionMode:'same_membership_current_facts'},capturedAt}));
  expect(html).not.toContain('Focused whole-section projection');expect(html).not.toContain('Do not claim');
  expect(html).toContain('For every selected call');expect(html).toContain('complete available summaries');expect(html).toContain('Phase scorecards, all-fixes lists and strengths were left out');
  expect(html).toContain('omitted sections do not support this answer');expect(html).toContain('do not independently establish buyers');expect(html).toContain('what caused an outcome');
  expect(html).toContain(capturedAt?'report data was rechecked when this answer was prepared':'report data rechecked for this answer');
 }
});
it('leaves unknown projection text and custom warning tails intact',()=>{
 const custom=knownProjection+' Additional restriction: two calls lack the coaching section.';
 const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{model:'writer',sourceProjection:{profile:'focused_concerns_coaching',limitation:custom},warnings:['Custom warning: June source dates remain uncertain.']}}));
 expect(html).toContain(custom);expect(html).toContain('Custom warning: June source dates remain uncertain.');
});
it('distinguishes a fresh selection from the same membership and dates historical selection claims',()=>{
 const live=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{model:'writer',callSelectionMode:'fresh_latest',sourceProjection:{limitation:'Complete saved report sections supplied; no task projection applied.'}}}));
 expect(live).toContain('Fresh selection · latest matching calls for this answer.');expect(live).toContain('All available saved report sections');
 const saved=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{model:'writer',callSelectionMode:'fresh_latest'},capturedAt:'2026-12-16T01:00:00Z'}));
 expect(saved).toContain('when this answer was prepared');expect(saved).toContain('Historical answer snapshot');
 const unknown=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{model:'writer',callSelectionMode:'unknown'}}));
 expect(unknown).not.toContain('Fresh selection');expect(unknown).not.toContain('Same selected calls');
});
