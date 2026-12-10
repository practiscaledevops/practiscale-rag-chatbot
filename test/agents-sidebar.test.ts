import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {beforeEach, expect, it, vi} from 'vitest';
const m=vi.hoisted(()=>({open:true}));
vi.mock('react',async original=>{const actual=await original<typeof import('react')>();return {...actual,useState:(value:unknown)=>actual.useState(value===true?m.open:value)};});
import {AgentsSidebarProvider, AgentsSidebarSection} from '@/components/AgentsSidebar';
beforeEach(()=>{m.open=true;});
const render=()=>renderToStaticMarkup(createElement(AgentsSidebarProvider,null,createElement(AgentsSidebarSection)));

it('provides an accessible agents section in the navigation sidebar',()=>{
  const html=render();
  expect(html).toContain('aria-label="Agents workspace"');
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('No saved agents for this chat.');
});
it('keeps the same portal destination mounted when the section is collapsed',()=>{
  const open=render();m.open=false;const closed=render();
  expect(closed).toContain('aria-expanded="false"');expect(closed).toContain('hidden=""');
  expect(closed).toContain('max-h-[50dvh]');
  expect(closed.match(/aria-controls="([^"]+)"/)?.[1]).toBe(open.match(/aria-controls="([^"]+)"/)?.[1]);
  expect(closed).toContain('No saved agents for this chat.');
});
it('does not introduce a second agents workspace outside the app-shell provider',()=>{
  expect(renderToStaticMarkup(createElement(AgentsSidebarSection))).toBe('');
});
