import {beforeEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({user:{id:'owner',email:'owner@example.test'} as {id:string;email:string}|null,responses:[] as {data:unknown;error:{code:string;message?:string}|null}[],calls:[] as {table:string;select?:string;filters:unknown[][]}[],getUser:vi.fn()}));
vi.mock('@/lib/auth',()=>({getUser:()=>{m.getUser();return Promise.resolve(m.user);}}));
vi.mock('@/lib/supabase-server',()=>({createSupabaseServiceClient:()=>{throw Error('must not bypass RLS');},createSupabaseServerClient:async()=>({from:(table:string)=>{const call={table,select:'',filters:[] as unknown[][]};m.calls.push(call);const q={select:(columns:string)=>{call.select=columns;return q;},eq:(...args:unknown[])=>{call.filters.push(args);return q;},maybeSingle:async()=>m.responses.shift()??{data:null,error:null}};return q;}})}));
vi.mock('@/lib/capabilities',()=>({peekCapabilityManifest:()=>({}),effectiveCapabilities:()=>['chat.knowledge']}));
import {getSessionProfile} from '@/lib/admin';
const profile={id:'owner',email:'owner@example.test',display_name:'Owner',role:'user',is_active:true,permissions:{features:{chat:true}},can_use_all_models:false,team_id:'primary-team',team:{id:'primary-team',name:'Team Mike'}};
beforeEach(()=>{m.user={id:'owner',email:'owner@example.test'};m.calls=[];m.responses=[];m.getUser.mockClear();});
it('resolves the verified owner and primary team in one RLS read instead of two serial queries',async()=>{
 m.responses=[{data:profile,error:null}];const result=await getSessionProfile();
 expect(result?.team).toEqual({id:'primary-team',name:'Team Mike'});expect(result?.permissions).toEqual(profile.permissions);expect(m.getUser).toHaveBeenCalledOnce();
 expect(m.calls).toHaveLength(1);expect(m.calls[0].select).toContain('team:teams!profiles_team_id_fkey(id,name)');expect(m.calls[0].select).not.toContain('!inner');expect(m.calls[0].filters).toEqual([['id','owner']]);
});
it('does not fetch a hidden, missing, mismatched or ambiguous primary team through another path',async()=>{
 for(const team of [null,{id:'other-team',name:'Other'},[{id:'primary-team',name:'A'},{id:'other-team',name:'B'}]]){
  m.calls=[];m.responses=[{data:{...profile,team},error:null}];expect((await getSessionProfile())?.team).toBeNull();expect(m.calls).toHaveLength(1);
 }
});
it('keeps signed-out and deactivated users denied without a team followup or service-role client',async()=>{
 m.user=null;expect(await getSessionProfile()).toBeNull();expect(m.calls).toHaveLength(0);
 m.user={id:'owner',email:'owner@example.test'};m.responses=[{data:{...profile,is_active:false},error:null}];expect(await getSessionProfile()).toBeNull();expect(m.calls).toHaveLength(1);
});
it('retains an owner-scoped legacy lookup only when PostgREST reports the absent FK relationship',async()=>{
 m.responses=[{data:null,error:{code:'PGRST200'}},{data:{...profile,team:undefined},error:null},{data:{id:'primary-team',name:'Team Mike'},error:null}];
 expect((await getSessionProfile())?.team).toEqual({id:'primary-team',name:'Team Mike'});
 expect(m.calls.map(call=>call.table)).toEqual(['profiles','profiles','teams']);expect(m.calls[1].filters).toEqual([['id','owner']]);expect(m.calls[2].filters).toEqual([['id','primary-team']]);
});
it('fails closed on denied or failed profile reads instead of authorizing default active permissions',async()=>{
 for(const code of ['42501','503','PGRST201']){m.calls=[];m.responses=[{data:null,error:{code}}];expect(await getSessionProfile()).toBeNull();expect(m.calls).toHaveLength(1);}
});
