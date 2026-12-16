import {it,expect,vi} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {SavedResearchAnswer} from '@/app/(app)/_components/SavedResearchAnswer';
import {compactOriginalResearchAnswer,researchResultMessage,savedResearchAnswerId,readSavedResearchAnswer,savedAnswerSections,hydrateResearchExports} from '@/lib/saved-research-answer';
import {upsertResearchResult,type ResearchRun} from '@/lib/research-runs';
import {visibleAnswerText} from '@/lib/answer-display';
import {fitMessagesForBrain} from '@/lib/brain';
import {prepareChatRequest} from '@/lib/message-times';
const id='11111111-1111-4111-8111-111111111111';
const full=Array.from({length:10},(_,i)=>'## Script '+(i+1)+'\n\n'+('A complete spoken paragraph. '.repeat(450))+'\n\nFinal qualification for script '+(i+1)+'.\n\n').join('');
const run:ResearchRun={id,title:'Saved writing',startedAt:1,userId:'owner',conversationId:'chat',originTurnId:'user'};
it('stores and forwards a compact original-result pointer for a >100k answer without losing the research handoff',()=>{
 expect(full.length).toBeGreaterThan(100000);const before=[{id:'user',role:'user',content:'Write ten scripts'}];
 const result=upsertResearchResult(before,run,full,'owner','chat',()=>({id:'answer',role:'assistant',content:''}));
 expect(result[1].content.length).toBeLessThan(1000);expect(savedResearchAnswerId(result[1].content)).toBe(id);
 const body=prepareChatRequest({id:'chat',messages:[...result,{id:'followup',role:'user',content:'Shorten script 10'}]});
 expect(JSON.stringify(body).length).toBeLessThan(2000);
 const outgoing=fitMessagesForBrain(result.map(row=>({...row,role:row.role as 'user'|'assistant'})));
 expect(outgoing[1].content).toContain('[Completed research job: '+id+']');expect(outgoing[1].content).not.toContain('[Saved research answer:');
 expect(visibleAnswerText(result[1].content)).not.toContain(id);expect(before).toHaveLength(1);
});
it('keeps reference attachment idempotent across revisions and never replaces a later rewritten answer',()=>{
 const initial=upsertResearchResult([{id:'user',role:'user',content:'Write scripts'}],run,full,'owner','chat',()=>({id:'original',role:'assistant',content:''}));
 const followup={id:'later',role:'assistant',content:'A separate rewrite.\n[Completed research job: '+id+']'};
 const transcript=[...initial,{id:'u2',role:'user',content:'Rewrite it'},followup];
 const again=upsertResearchResult(transcript,run,full+'Updated source correction.','owner','chat',()=>({id:'must-not-add',role:'assistant',content:''}));
 expect(again).toBe(transcript);expect(again.at(-1)).toBe(followup);expect(again.filter(row=>row.id==='original')).toHaveLength(1);
 const legacy=full+'\n[Research result attachment: '+id+']\n[Completed research job: '+id+']';
 expect(savedResearchAnswerId(compactOriginalResearchAnswer(legacy))).toBe(id);
 const rewrite=full+'\n[Completed research job: '+id+']';expect(compactOriginalResearchAnswer(rewrite)).toBe(rewrite);
});
it('partitions whole saved sections exactly, preserving script10 and fenced heading-like text',()=>{
 const sample=full.replace('Final qualification for script 1.','```text\n## Not another script\nA caveat.\n```\nFinal qualification for script 1.');
 const parts=savedAnswerSections(sample);expect(parts.map(part=>part.content).join('')).toBe(sample);expect(parts).toHaveLength(10);
 expect(parts.at(-1)?.content).toContain('Final qualification for script 10.');expect(parts[0].content).toContain('## Not another script');
 const many=Array.from({length:300},(_,i)=>'## Part '+i+'\nBody.\n').join('');expect(savedAnswerSections(many).length).toBeLessThanOrEqual(64);expect(savedAnswerSections(many).map(part=>part.content).join('')).toBe(many);
});
it('renders one full section with accessible wrapping navigation and explicit full-answer copy/download',()=>{
 const html=renderToStaticMarkup(createElement(SavedResearchAnswer,{jobId:id,seed:full,status:'completed'}));
 expect(html).toContain('aria-label="Full saved answer"');expect(html).toContain('aria-label="Saved answer sections"');expect(html).toContain('<select');expect(html).toContain('Saved answer section</label>');expect(html).toContain('aria-describedby=');expect(html).toContain('flex-wrap');expect(html).toContain('Previous saved answer section');expect(html).toContain('Next saved answer section');expect(html.match(/<button/g)?.length).toBeLessThanOrEqual(5);
 expect(html).toContain('Script 10');expect(html).toContain('Final qualification for script 1.');expect(html).not.toContain('Final qualification for script 10.');
 expect(html).toContain('Copy full answer');expect(html).toContain('Download full answer');expect(html).toContain('include the entire saved answer');expect(html).not.toContain('Loading the full saved answer');
 const partial=renderToStaticMarkup(createElement(SavedResearchAnswer,{jobId:id,seed:full,status:'partial'}));expect(partial).toContain('saved partial result');
 const deferred=renderToStaticMarkup(createElement(SavedResearchAnswer,{jobId:id,autoLoad:false}));expect(deferred).toContain('Open full saved answer');expect(deferred).not.toContain('Loading the full saved answer');
});
it('loads through current authorized GET only, denies stale/wrong jobs, and does not start jobs or generate',async()=>{
 const fetcher=vi.fn().mockResolvedValue(Response.json({job:{id,status:'completed',result:{deliverable:full}}}));
 expect((await readSavedResearchAnswer(id,new AbortController().signal,fetcher)).answer).toBe(full.trimEnd());expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',cache:'no-store'});
 for(const status of [401,403,404])await expect(readSavedResearchAnswer(id,new AbortController().signal,vi.fn().mockResolvedValue(new Response('',{status})))).rejects.toThrow();
 for(const job of [{id:'other',status:'completed',result:{deliverable:full}},{id,status:'running',result:{deliverable:full}},{id,status:'completed',result:{}}])await expect(readSavedResearchAnswer(id,new AbortController().signal,vi.fn().mockResolvedValue(Response.json({job})))).rejects.toThrow();
 const canceled=new AbortController();canceled.abort();await expect(readSavedResearchAnswer(id,canceled.signal,fetcher)).rejects.toThrow();expect(fetcher).toHaveBeenCalledOnce();
});
it('rehydrates full exports once per job without changing stored or followup payloads, and refuses partial-access exports',async()=>{
 const pointer=researchResultMessage(full,id),messages=[{role:'assistant',content:pointer},{role:'assistant',content:pointer}];
 const fetcher=vi.fn().mockResolvedValue(Response.json({job:{id,status:'completed',result:{deliverable:full}}}));
 const output=await hydrateResearchExports(messages,new AbortController().signal,fetcher);expect(output[0].content).toBe(full.trimEnd());expect(fetcher).toHaveBeenCalledOnce();expect(messages[0].content).toBe(pointer);
 await expect(hydrateResearchExports(messages,new AbortController().signal,vi.fn().mockResolvedValue(new Response('',{status:403})))).rejects.toThrow();
});
