import { expect, it } from 'vitest';
import { readResearchRuns, researchStorageKey } from '@/lib/research-runs';

it('isolates saved analyses by both signed-in user and chat', () => {
  const now = Date.now();
  const own = {id:'job',title:'51 calls',startedAt:now,userId:'ceo',conversationId:'chat-51'};
  const raw = JSON.stringify([own,{...own,id:'other-chat',conversationId:'chat-80'},{...own,id:'other-user',userId:'staff'}, {id:'legacy',title:'Unowned',startedAt:now}]);
  expect(readResearchRuns(raw,'ceo','chat-51',now)).toEqual([own]);
  expect(readResearchRuns(raw,'ceo','new-chat',now)).toEqual([]);
  expect(researchStorageKey('ceo','chat-51')).not.toBe(researchStorageKey('ceo','chat-80'));
  expect(researchStorageKey('ceo','chat-51')).not.toBe(researchStorageKey('staff','chat-51'));
});

it('fails closed for malformed storage or absent owner identity', () => {
  expect(readResearchRuns('{','ceo','chat')).toEqual([]);
  expect(readResearchRuns('[{"id":"global"}]','','chat')).toEqual([]);
});
