import {it,expect,vi,afterEach} from 'vitest';
import {recoveredReply,recoveryTarget,recoverSavedReply,savedReplyRecoveryReason,savedReplyAttemptKey,type RecoveryCurrent,type RecoveryTarget} from '@/lib/saved-reply-recovery';
import {markInflight,markDone,getChatSession} from '@/lib/chat-sessions';
const time='2026-12-10T22:00:00.000Z',marker='[Completed research job: 11111111-1111-4111-8111-111111111111]';
const target:RecoveryTarget={chatId:'chat',conversationId:'owned',userId:'local-user-id',userContent:'Write that script',userTime:time,epoch:0,attemptStartedAt:Date.parse(time)+100};
const current=():RecoveryCurrent=>({chatId:'chat',conversationId:'owned',epoch:0,blocked:false,messages:[{id:'local-user-id',role:'user',content:'Write that script',createdAt:time},{id:'local-answer',role:'assistant',content:''}]});
const saved=()=>({conversationId:'owned',messages:[{id:'database-user-id',role:'user',content:'Write that script',createdAt:time},{id:'database-answer-id',role:'assistant',content:'Complete saved script\n\n'+marker,createdAt:'2026-12-10T22:00:31.000Z'}]});
afterEach(()=>vi.useRealTimers());
it('treats ready-empty as a saved-reply recovery candidate without blaming a provider or replaying a request',()=>{
 expect(savedReplyRecoveryReason('ready',undefined,true)).toBe('empty');
 expect(savedReplyRecoveryReason('error',new Error('interrupted'),false)).toBe('error');
 expect(savedReplyRecoveryReason('ready',undefined,false)).toBeNull();expect(savedReplyRecoveryReason('streaming',undefined,true)).toBeNull();
 expect(savedReplyAttemptKey(target)).not.toBe(savedReplyAttemptKey({...target,chatId:'another-thread'}));
 expect(savedReplyAttemptKey(target)).not.toBe(savedReplyAttemptKey({...target,epoch:1}));
});
it('recovers a delayed third-turn business report after ready-empty at9.374s using GETs only and preserving the first two turns',async()=>{
 vi.useFakeTimers();const started=Date.parse(time);vi.setSystemTime(started+9374);
 const first=[{id:'u1',role:'user',content:'how many appointment setters we have',createdAt:'2026-12-10T21:58:00Z'},{id:'a1',role:'assistant',content:'Setter report.'},{id:'u2',role:'user',content:'which team is performing best',createdAt:'2026-12-10T21:59:00Z'},{id:'a2',role:'assistant',content:'Team report.'}];
 const live:RecoveryCurrent={...current(),messages:[...first,{id:'u3',role:'user',content:'Show-up rate this month',createdAt:time},{id:'empty3',role:'assistant',content:''}]};
 const third={...target,userId:'u3',userContent:'Show-up rate this month'};
 const fetcher=vi.fn().mockImplementation(async()=>Response.json({conversationId:'owned',messages:Date.now()>=started+14000?[{id:'stored-u3',role:'user',content:third.userContent,createdAt:time},{id:'stored-a3',role:'assistant',content:'Business report: the source-calculated show-up rate.',createdAt:new Date(started+14000).toISOString()}]:[]}));
 const apply=vi.fn();expect(savedReplyRecoveryReason('ready',undefined,true)).toBe('empty');
 const pending=recoverSavedReply({target:third,current:()=>live,apply,signal:new AbortController().signal,fetcher});
 await vi.advanceTimersByTimeAsync(4749);expect(apply).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(1);
 expect(await pending).toBe(true);expect(fetcher).toHaveBeenCalledTimes(3);expect(fetcher.mock.calls.every(call=>call[1].method==='GET')).toBe(true);
 const restored=apply.mock.calls[0][0];expect(restored.slice(0,4)).toEqual(first);expect(restored[4]).toBe(live.messages[4]);expect(restored[5].content).toBe('Business report: the source-calculated show-up rate.');
 expect(live.messages[5].content).toBe('');expect(apply).toHaveBeenCalledOnce();
});
it('does not apply delayed empty-output recovery after a chat switch or Stop during its waiting period',async()=>{
 vi.useFakeTimers();let live=current();const fetcher=vi.fn().mockResolvedValue(Response.json(saved())),apply=vi.fn();
 const pending=recoverSavedReply({target,current:()=>live,apply,signal:new AbortController().signal,fetcher,delays:[250,1500]});
 live={...live,chatId:'other-thread',epoch:1};await vi.advanceTimersByTimeAsync(250);
 expect(await pending).toBe(false);expect(fetcher).not.toHaveBeenCalled();expect(apply).not.toHaveBeenCalled();
});
it('replaces a whitespace-only empty stream placeholder with the exact saved reply',()=>{
 const live=current();live.messages[1].content=' \n ';expect(recoveredReply(target,live,saved())?.[1].content).toContain('Complete saved script');
});
it('restores the exact persisted pair without replacing history/user identity or losing raw follow-up marker',()=>{
 const live=current(),result=recoveredReply(target,live,saved());
 expect(result?.[0]).toBe(live.messages[0]);expect(result?.[1].id).toBe('local-answer');expect(result?.[1].content).toContain(marker);expect(live.messages[1].content).toBe('');
});
it('rejects cross-chat, stopped, queued/edited, newer-turn and older-answer responses',()=>{
 const live=current();
 for(const changed of [{...live,chatId:'other'},{...live,conversationId:'other'},{...live,epoch:1},{...live,blocked:true},{...live,messages:[...live.messages,{id:'new-user',role:'user',content:'New task',createdAt:time}]},{...live,messages:[{...live.messages[0],content:'Edited task'},live.messages[1]]}])expect(recoveredReply(target,changed,saved())).toBeNull();
 expect(recoveredReply(target,live,{...saved(),conversationId:'other'})).toBeNull();
 const older=saved();older.messages[1].createdAt=time;expect(recoveredReply(target,live,older)).toBeNull();
 const duplicate=saved();duplicate.messages[0].createdAt='2026-12-10T21:00:00.000Z';expect(recoveredReply(target,live,duplicate)).toBeNull();
});
it('refuses empty replies or locally edited assistant text but can extend an actual streamed prefix',()=>{
 const empty=saved();empty.messages[1].content='';expect(recoveredReply(target,current(),empty)).toBeNull();
 const modified=current();modified.messages[1].content='My manually edited answer';expect(recoveredReply(target,modified,saved())).toBeNull();
 modified.messages[1].content='Complete saved';expect(recoveredReply(target,modified,saved())?.[1].content).toContain(marker);
 expect(recoveryTarget('chat','owned',[{id:'u',role:'user',content:'No timestamp'}],0)).toBeNull();
});
it('makes GET-only bounded recovery reads and applies one matching answer',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({conversationId:'owned',messages:[]})).mockResolvedValueOnce(Response.json(saved())),apply=vi.fn();
 expect(await recoverSavedReply({target,current,apply,signal:new AbortController().signal,fetcher,delays:[0,0,0]})).toBe(true);
 expect(fetcher).toHaveBeenCalledTimes(2);expect(fetcher.mock.calls.every(call=>call[1].method==='GET'&&call[1].cache==='no-store')).toBe(true);expect(apply).toHaveBeenCalledOnce();expect(apply.mock.calls[0][0][1].content).toContain(marker);
});
it('ignores a stale in-flight GET after Stop or a new chat and does not run further reads',async()=>{
 let resolve!:(value:Response)=>void;let live=current();const fetcher=vi.fn().mockImplementation(()=>new Promise<Response>(done=>{resolve=done;})),apply=vi.fn();
 const pending=recoverSavedReply({target,current:()=>live,apply,signal:new AbortController().signal,fetcher,delays:[0,0]});
 live={...live,epoch:1};resolve(Response.json(saved()));expect(await pending).toBe(false);expect(apply).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledOnce();
});
it('does not apply or replay generation after abort and stops on authorization failure',async()=>{
 const controller=new AbortController(),apply=vi.fn(),fetcher=vi.fn().mockResolvedValue(Response.json(saved()));controller.abort();
 expect(await recoverSavedReply({target,current,apply,signal:controller.signal,fetcher,delays:[0]})).toBe(false);expect(fetcher).not.toHaveBeenCalled();
 const denied=vi.fn().mockResolvedValue(new Response('',{status:403}));expect(await recoverSavedReply({target,current,apply,signal:new AbortController().signal,fetcher:denied,delays:[0,0]})).toBe(false);expect(denied).toHaveBeenCalledOnce();expect(apply).not.toHaveBeenCalled();
});
it('does not overwrite any local edit while the read is in flight, even a matching saved-answer prefix',async()=>{
 let resolve!:(value:Response)=>void;let live=current();const apply=vi.fn(),fetcher=vi.fn().mockImplementation(()=>new Promise<Response>(done=>{resolve=done;}));
 const pending=recoverSavedReply({target,current:()=>live,apply,signal:new AbortController().signal,fetcher,delays:[0,0]});
 live={...live,messages:[live.messages[0],{...live.messages[1],content:'Complete saved'}]};resolve(Response.json(saved()));
 expect(await pending).toBe(false);expect(apply).not.toHaveBeenCalled();expect(fetcher).toHaveBeenCalledOnce();
});
it('accepts an identical plain saved reply after a delayed EOF error only for the new attempt timestamp',()=>{
 const live=current(),snapshot=saved();snapshot.messages[1].content='Complete typed report';live.messages[1].content='Complete typed report';
 expect(recoveredReply(target,live,snapshot)?.[1].content).toBe('Complete typed report');
 snapshot.messages[1].createdAt=time;expect(recoveredReply(target,live,snapshot)).toBeNull();
});
it('waits for the failed-stream session cleanup before its first bounded GET',async()=>{
 vi.useFakeTimers();markInflight('recovery-cleanup');const fetcher=vi.fn().mockResolvedValue(Response.json(saved())),apply=vi.fn();
 const pending=recoverSavedReply({target,current:()=>({...current(),blocked:getChatSession('recovery-cleanup').inflight}),apply,signal:new AbortController().signal,fetcher,delays:[250]});
 expect(fetcher).not.toHaveBeenCalled();markDone('recovery-cleanup');await vi.advanceTimersByTimeAsync(250);
 expect(await pending).toBe(true);expect(fetcher).toHaveBeenCalledOnce();expect(apply).toHaveBeenCalledOnce();
});
