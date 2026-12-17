import {it,expect,vi,beforeEach} from 'vitest';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
const m=vi.hoisted(()=>({index:0,jobs:[{id:'job',title:'Authorized work'}],polls:[] as string[]}));
vi.mock('react',async original=>{const actual=await original<typeof import('react')>();return{...actual,useState:(value:unknown)=>{const index=m.index++;return actual.useState(index===0?true:index===2?m.jobs:value);}};});
vi.mock('@/app/(app)/_components/JobProgress',()=>({JobProgress:({jobId}:{jobId:string})=>{m.polls.push(jobId);return createElement('p',null,'Saved progress');}}));
import {SavedAnalyses} from '@/app/(app)/_components/SavedAnalyses';
beforeEach(()=>{m.index=0;m.polls=[];});
it('keeps script navigation separate from saved agent jobs',()=>{
 const html=renderToStaticMarkup(createElement(SavedAnalyses,{runs:[],onAttach:()=>{},onShowScripts:()=>{}}));
 expect(html).toContain('Go to the latest scripts in this chat');
 expect(html).toContain('Background analyses appear here');
});
it('does not mount a second poller for an already displayed current-chat job',()=>{
 const html=renderToStaticMarkup(createElement(SavedAnalyses,{runs:[{id:'job',title:'Authorized work',startedAt:1,userId:'u',conversationId:'c'}],onAttach:()=>{}}));expect(m.polls).toEqual([]);expect(html).toContain('already available');
});
it('keeps explicit progress/Stop access available for an authorized hidden or legacy job',()=>{
 renderToStaticMarkup(createElement(SavedAnalyses,{runs:[],onAttach:()=>{}}));expect(m.polls).toEqual(['job']);
});
