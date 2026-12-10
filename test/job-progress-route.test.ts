import {it,expect,vi,beforeEach} from 'vitest';
const m=vi.hoisted(()=>({profile:vi.fn(),cap:vi.fn(),progress:vi.fn(),session:'verified-session' as string|undefined}));
vi.mock('@/lib/admin',()=>({getSessionProfile:m.profile}));
vi.mock('@/lib/access',()=>({accessFromProfile:(profile:unknown)=>profile,hasCapability:m.cap}));
vi.mock('@/lib/brain',()=>({brainJobProgress:m.progress,brainAuditDownload:vi.fn(),BrainRequestError:class extends Error{status=500}}));
vi.mock('@/lib/demo/mode',()=>({isDemo:()=>false}));
vi.mock('@/lib/supabase-server',()=>({createSupabaseServerClient:async()=>({auth:{getSession:async()=>({data:{session:m.session?{access_token:m.session}:null}})}})}));
import {GET} from '@/app/api/jobs/[id]/route';
beforeEach(()=>{vi.clearAllMocks();m.profile.mockResolvedValue({userId:'user'});m.cap.mockReturnValue(true);m.session='verified-session';m.progress.mockResolvedValue({job:{id:'saved',status:'partial',result:{coverage:{analyzedCalls:60,snapshotCalls:61}}},tasks:[]});});
const read=(view='')=>GET(new Request('http://localhost/api/jobs/saved'+view),{params:Promise.resolve({id:'saved'})});
it('keeps default polls thin and forwards report view only for an explicit details read',async()=>{
 expect((await read()).status).toBe(200);expect(m.progress.mock.calls[0][2].view).toBeUndefined();
 expect((await read('?view=report')).status).toBe(200);expect(m.progress.mock.calls[1][2].view).toBe('report');
 expect(m.progress.mock.calls[1][1]).toBe('verified-session');
 expect(m.progress.mock.calls[1][2].signal).toBeInstanceOf(AbortSignal);
});
it('retains transcript and session requirements for full report details',async()=>{
 m.cap.mockImplementation((_profile:unknown,cap:string)=>cap!=='data.transcript');expect((await read('?view=report')).status).toBe(403);expect(m.progress).not.toHaveBeenCalled();
 m.cap.mockReturnValue(true);m.session=undefined;expect((await read()).status).toBe(401);expect(m.progress).not.toHaveBeenCalled();
});
