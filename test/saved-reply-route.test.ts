import {it,expect,vi,beforeEach} from 'vitest';
const m=vi.hoisted(()=>({user:{id:'owner'} as {id:string}|null,owner:true,answer:'Saved complete answer',requests:[] as {table:string;calls:any[]}[]}));
vi.mock('@/lib/auth',()=>({getUser:async()=>m.user}));
vi.mock('@/lib/supabase-server',()=>({createSupabaseServerClient:async()=>({from:(table:string)=>{const row={table,calls:[] as any[]};m.requests.push(row);const q:any={};for(const op of ['select','eq','order','limit','abortSignal'])q[op]=(...args:any[])=>{row.calls.push([op,...args]);return q;};q.maybeSingle=async()=>({data:m.owner?{id:'11111111-1111-4111-8111-111111111111'}:null,error:null});q.then=(resolve:any)=>Promise.resolve({data:[{id:'assistant',role:'assistant',content:m.answer,created_at:'2026-12-10T22:00:31Z'},{id:'user',role:'user',content:'Prompt',created_at:'2026-12-10T22:00:00Z'}],error:null}).then(resolve);return q;}})}));
import {GET} from '@/app/api/conversations/[id]/saved-reply/route';
const id='11111111-1111-4111-8111-111111111111';
beforeEach(()=>{m.user={id:'owner'};m.owner=true;m.requests=[];m.answer='Saved complete answer';});
it('uses authenticated ownership and a bounded no-store read without writes/model calls',async()=>{
 const response=await GET(new Request('http://localhost'),{params:Promise.resolve({id})}),body=await response.json();
 expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');expect(body.messages.map((r:any)=>r.role)).toEqual(['user','assistant']);
 expect(m.requests[0].calls).toContainEqual(['eq','user_id','owner']);expect(m.requests[1].calls).toContainEqual(['eq','conversation_id',id]);expect(m.requests[1].calls).toContainEqual(['limit',3]);
});
it('does not read any foreign or signed-out conversation messages',async()=>{
 m.user=null;expect((await GET(new Request('http://localhost'),{params:Promise.resolve({id})})).status).toBe(401);expect(m.requests).toHaveLength(0);
 m.user={id:'owner'};m.owner=false;expect((await GET(new Request('http://localhost'),{params:Promise.resolve({id})})).status).toBe(404);expect(m.requests).toHaveLength(1);
});
it('restores a compact pointer for a legacy >100k original job answer without losing its followup research reference',async()=>{
 m.answer='Script body. '.repeat(10000)+'\n[Research result attachment: '+id+']\n[Completed research job: '+id+']';
 const response=await GET(new Request('http://localhost'),{params:Promise.resolve({id})}),body=await response.json();
 const answer=body.messages.at(-1);expect(answer.content.length).toBeLessThan(1000);expect(answer.content).toContain('[Saved research answer: '+id+']');expect(answer.content).toContain('[Completed research job: '+id+']');expect(body.messages[0].content).toBe('Prompt');expect(answer.responseMetadata).toBeUndefined();
});
