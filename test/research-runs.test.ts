import { expect, it, vi } from 'vitest';
import { researchRunsForStorage, hasResearchResult, upsertResearchResult, visibleResearchRuns, readResearchRuns, researchStorageKey, researchOriginMatches, readAuthorizedSavedAnalyses } from '@/lib/research-runs';

it('isolates saved analyses by both signed-in user and chat', () => {
  const now = Date.now();
  const own = {id:'job',title:'51 calls',startedAt:now,userId:'ceo',conversationId:'chat-51'};
  const raw = JSON.stringify([own,{...own,id:'other-chat',conversationId:'chat-80'},{...own,id:'other-user',userId:'staff'}, {id:'legacy',title:'Unowned',startedAt:now}]);
  expect(readResearchRuns(raw,'ceo','chat-51',now)).toEqual([own]);
  expect(readResearchRuns(raw,'ceo','new-chat',now)).toEqual([]);
  expect(researchStorageKey('ceo','chat-51')).not.toBe(researchStorageKey('ceo','chat-80'));
  expect(researchStorageKey('ceo','chat-51')).not.toBe(researchStorageKey('staff','chat-51'));
});

it('reveals saved titles only after the current user is authorized for that exact job',async()=>{
  const own='11111111-1111-4111-8111-111111111111',denied='22222222-2222-4222-8222-222222222222',wrong='33333333-3333-4333-8333-333333333333';
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({job:{id:own,title:'Authorized title'}})).mockResolvedValueOnce(Response.json({error:'Denied'},{status:403})).mockResolvedValueOnce(Response.json({job:{id:own,title:'Wrong job response'}}));
  expect(await readAuthorizedSavedAnalyses([own,own,denied,wrong,'invalid'],fetcher)).toEqual([{id:own,title:'Authorized title'}]);
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('anchors progress to the original user turn even after persisted message IDs change',()=>{
  const run={id:'job',title:'analysis',startedAt:1,userId:'ceo',conversationId:'chat',originTurnId:'before-save',originText:'Analyze my last 51 calls',originUserIndex:0};
  expect(researchOriginMatches(run,{id:'database-id',content:run.originText},0)).toBe(true);
  expect(researchOriginMatches(run,{id:'other',content:run.originText},1)).toBe(false);
  expect(researchOriginMatches(run,{id:'other',content:'Company-wide calls'},0)).toBe(false);
  expect(hasResearchResult([{content:'Script\n\n[Completed research job: job]'}],'job')).toBe(true);
  expect(hasResearchResult([{content:'[Completed research job: other]'}],'job')).toBe(false);
});

it('fails closed for malformed storage or absent owner identity', () => {
  expect(readResearchRuns('{','ceo','chat')).toEqual([]);
  expect(readResearchRuns('[{"id":"global"}]','','chat')).toEqual([]);
});

it('the panel and latest-message status exclude foreign chat runs even during a storage scope transition',()=>{
 const own={id:'one',title:'Own work',startedAt:1,userId:'user',conversationId:'chat'};
 expect(visibleResearchRuns([own,{...own,id:'foreign',conversationId:'other'},{...own,id:'hidden',hidden:true},{...own,id:'other-user',userId:'other'}],'user','chat')).toEqual([own]);
 expect(visibleResearchRuns([own],'user','new-chat')).toEqual([]);
});

it('replaces only the original scoped result after same-job correction, leaving later marked follow-ups intact',()=>{
 const id='11111111-1111-4111-8111-111111111111',marker='[Completed research job: '+id+']';
 const run={id,title:'Saved work',startedAt:1,userId:'owner',conversationId:'chat',originTurnId:'brief',originUserIndex:0,originText:'Analyze these calls'};
 const messages=[{id:'brief',role:'user',content:run.originText},{id:'result',role:'assistant',content:'Old result\n\n'+marker},{id:'followup-question',role:'user',content:'Make that warmer'},{id:'followup-answer',role:'assistant',content:'Warm answer\n\n'+marker}];
 const updated=upsertResearchResult(messages,run,'Corrected result','owner','chat',()=>({id:'unused',role:'assistant',content:''}));
 expect(updated).toHaveLength(4);expect(updated[1].id).toBe('result');expect(updated[1].content).toContain('Corrected result');expect(updated[1].content).toContain('[Research result attachment: '+id+']');expect(updated[3]).toBe(messages[3]);expect(messages[1].content).toContain('Old result');
 const reloaded=JSON.parse(JSON.stringify(updated));expect(upsertResearchResult(reloaded,run,'Corrected result','owner','chat',()=>({id:'duplicate',role:'assistant',content:''}))).toBe(reloaded);
 const revisedAgain=upsertResearchResult(reloaded,run,'Final corrected result','owner','chat',()=>({id:'duplicate',role:'assistant',content:''}));expect(revisedAgain).toHaveLength(4);expect(revisedAgain[1].id).toBe('result');expect(revisedAgain[3].content).toBe(messages[3].content);
 expect(upsertResearchResult(messages,run,'Foreign update','other','chat',()=>messages[1])).toBe(messages);expect(upsertResearchResult(messages,run,'Foreign chat','owner','another-chat',()=>messages[1])).toBe(messages);
});
it('never replaces a later follow-up if the legacy original attachment can no longer be identified',()=>{
 const id='11111111-1111-4111-8111-111111111111',marker='[Completed research job: '+id+']';const run={id,title:'Saved',startedAt:1,userId:'owner',conversationId:'chat',originTurnId:'missing-origin'};
 const messages=[{id:'question',role:'user',content:'A follow-up after compacted history'},{id:'answer',role:'assistant',content:'Keep this later answer\n\n'+marker}];
 const updated=upsertResearchResult(messages,run,'Corrected saved result','owner','chat',()=>({id:'restored-result',role:'assistant',content:''}));expect(updated).toHaveLength(3);expect(updated[1]).toBe(messages[1]);expect(updated[2].id).toBe('restored-result');
 expect(upsertResearchResult(updated,run,'Corrected saved result','owner','chat',()=>({id:'duplicate',role:'assistant',content:''}))).toBe(updated);
});

it('retains the newest20 scoped runs, including active preparations, across reload',()=>{
 const runs=Array.from({length:25},(_,i)=>({id:'job-'+i,title:'Work',startedAt:i,userId:'owner',conversationId:'chat',preparing:i===24}));
 const stored=researchRunsForStorage([...runs,{...runs[24],id:'foreign',conversationId:'other'}],'owner','chat');expect(stored).toHaveLength(20);expect(stored[0].id).toBe('job-5');expect(stored.at(-1)?.id).toBe('job-24');expect(stored.at(-1)?.preparing).toBe(true);expect(researchRunsForStorage(runs,'owner','chat',0)).toEqual([]);expect(researchRunsForStorage(runs,'','chat')).toEqual([]);
});
it('aborts legacy saved-analysis authorization reads without exposing delayed titles',async()=>{
 const controller=new AbortController(),id='11111111-1111-4111-8111-111111111111';const fetcher=vi.fn().mockImplementation((_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('aborted')))));
 const pending=readAuthorizedSavedAnalyses([id],fetcher,controller.signal);controller.abort();expect(await pending).toEqual([]);expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
});
