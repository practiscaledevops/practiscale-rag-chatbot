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
});
