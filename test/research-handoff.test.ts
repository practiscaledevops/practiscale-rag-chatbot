import {it, expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {GenerationReceipt} from '@/app/(app)/_components/CreativeStudio';

it('distinguishes an unstarted research workflow from a completed zero-source answer', () => {
  const html = renderToStaticMarkup(createElement(GenerationReceipt, {receipt:{mode:'background workflow',model:'none'}}));
  expect(html).toContain('saved workflow');
  expect(html).toContain('allocated automatically');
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
