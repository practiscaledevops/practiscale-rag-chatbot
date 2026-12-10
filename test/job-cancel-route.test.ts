import {it,expect,vi,beforeEach} from 'vitest';
const m=vi.hoisted(()=>({profile:vi.fn(),cap:vi.fn(),cancel:vi.fn(),session:'session' as string|undefined}));
vi.mock('@/lib/admin',()=>({getSessionProfile:m.profile}));
vi.mock('@/lib/access',()=>({accessFromProfile:(value:unknown)=>value,hasCapability:m.cap}));
vi.mock('@/lib/brain',()=>({brainCancelJob:m.cancel,BrainRequestError:class extends Error{status=403}}));
vi.mock('@/lib/supabase-server',()=>({createSupabaseServerClient:async()=>({auth:{getSession:async()=>({data:{session:m.session?{access_token:m.session}:null}})}})}));
import {POST} from '@/app/api/jobs/[id]/cancel/route';
const cancel=()=>POST(new Request('http://localhost/api/jobs/saved/cancel',{method:'POST'}),{params:Promise.resolve({id:'saved'})});
beforeEach(()=>{vi.clearAllMocks();m.profile.mockResolvedValue({userId:'ceo'});m.cap.mockReturnValue(true);m.session='session';m.cancel.mockResolvedValue({job:{id:'saved',status:'canceled'},changed:true});});
it('passes verified session to the scoped backend cancel operation',async()=>{
 expect((await cancel()).status).toBe(200);expect(m.cancel).toHaveBeenCalledWith('saved','session',expect.any(AbortSignal));
});
it('denies cancellation without current capabilities or verified session',async()=>{
 m.cap.mockReturnValue(false);expect((await cancel()).status).toBe(403);expect(m.cancel).not.toHaveBeenCalled();
 m.cap.mockReturnValue(true);m.session=undefined;expect((await cancel()).status).toBe(401);expect(m.cancel).not.toHaveBeenCalled();
});
