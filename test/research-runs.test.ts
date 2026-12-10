import { expect, it, vi } from 'vitest';
import { hasResearchResult, visibleResearchRuns, readResearchRuns, researchStorageKey, researchOriginMatches, readAuthorizedSavedAnalyses } from '@/lib/research-runs';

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
