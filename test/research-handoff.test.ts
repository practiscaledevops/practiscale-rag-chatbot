import {it, expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {GenerationReceipt} from '@/app/(app)/_components/CreativeStudio';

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
