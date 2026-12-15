import {it,expect,vi,beforeEach,afterEach} from 'vitest';
vi.mock('@/lib/demo/mode',()=>({isDemo:()=>false}));
const payload={version:2,groups:[{id:'chat',label:'Chat'}],capabilities:[{id:'chat.knowledge',label:'Knowledge',group:'chat',kind:'feature',defaultForMembers:true},{id:'data.transcript',label:'Calls',group:'chat',kind:'source_type',sensitive:true}]};
beforeEach(()=>{vi.resetModules();vi.stubEnv('BRAIN_API_URL','https://configured-brain.example');vi.stubEnv('BRAIN_API_KEY','unit-test-key');vi.spyOn(console,'error').mockImplementation(()=>{});vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-16T00:00:00Z'));});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});
it('keeps cold UI peeks synchronous and deduplicates simultaneous catalog reads',async()=>{
 let resolve!:(r:Response)=>void;const fetcher=vi.fn().mockImplementation(()=>new Promise<Response>(done=>{resolve=done;}));vi.stubGlobal('fetch',fetcher);
 const api=await import('@/lib/capabilities');const immediate=api.peekCapabilityManifest();expect(immediate.source).toBe('fallback');
 const a=api.fetchCapabilityManifest(),b=api.fetchCapabilityManifest({force:true});expect(fetcher).toHaveBeenCalledOnce();resolve(Response.json(payload));
 expect((await a).source).toBe('brain');expect((await b).version).toBe(2);expect(fetcher).toHaveBeenCalledOnce();
});
it('labels a retained live catalog stale after a refresh failure, keeping its original timestamp and grants unchanged',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json(payload)).mockRejectedValueOnce(new Error('refresh timeout'));vi.stubGlobal('fetch',fetcher);
 const api=await import('@/lib/capabilities'),first=await api.fetchCapabilityManifest();vi.advanceTimersByTime(300001);
 const stale=await api.fetchCapabilityManifest();expect(stale.source).toBe('brain');expect(stale.stale).toBe(true);expect(stale.reason).toBe('refresh timeout');expect(stale.fetchedAt).toBe(first.fetchedAt);expect(stale.capabilities).toEqual(first.capabilities);
 const actor={role:'admin' as const,permissions:{capabilities:[],capabilities_denied:['data.transcript','chat.knowledge']}};expect(api.effectiveCapabilities(actor,stale)).toEqual(api.effectiveCapabilities(actor,first));expect(api.effectiveCapabilities(actor,stale)).not.toContain('data.transcript');expect(api.effectiveCapabilities(actor,stale)).not.toContain('chat.knowledge');
 await api.fetchCapabilityManifest();expect(fetcher).toHaveBeenCalledTimes(2);
});
it('backs off failed cold reads and clears stale metadata after a successful refresh',async()=>{
 const fetcher=vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(Response.json(payload));vi.stubGlobal('fetch',fetcher);
 const api=await import('@/lib/capabilities');expect((await api.fetchCapabilityManifest()).source).toBe('fallback');await api.fetchCapabilityManifest();expect(fetcher).toHaveBeenCalledOnce();
 vi.advanceTimersByTime(60001);const live=await api.fetchCapabilityManifest();expect(live.source).toBe('brain');expect(live.stale).toBeUndefined();expect(live.reason).toBeUndefined();
});
