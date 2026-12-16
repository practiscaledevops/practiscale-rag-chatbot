import {afterEach,beforeEach,it,expect,vi} from 'vitest';
beforeEach(()=>{vi.resetModules();vi.stubEnv('BRAIN_API_KEY','unit-test-key');vi.stubEnv('BRAIN_API_URL','http://brain.test');});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('coalesces simultaneous catalog reads only and returns independent copies without changing model IDs',async()=>{
 let release!:(value:Response)=>void;const fetcher=vi.fn().mockImplementation(()=>new Promise<Response>(resolve=>{release=resolve;}));vi.stubGlobal('fetch',fetcher);
 const {fetchBrainModels}=await import('@/lib/models');const pending=Array.from({length:10},()=>fetchBrainModels());expect(fetcher).toHaveBeenCalledOnce();
 release(Response.json({models:[{id:'explicit-custom-model',label:'Custom writer',provider:'custom',available:true}]}));
 const catalogs=await Promise.all(pending);expect(catalogs.every(models=>models[0].id==='explicit-custom-model')).toBe(true);
 catalogs[0][0].label='Mutated by one caller';expect(catalogs[1][0].label).toBe('Custom writer');
 expect(fetcher.mock.calls[0][0]).toBe('http://brain.test/api/v1/models');expect(fetcher.mock.calls[0][1].next.revalidate).toBe(300);
 fetcher.mockResolvedValueOnce(Response.json({models:[{id:'explicit-custom-model',provider:'custom',available:false,reason:'Changed catalog'}]}));
 expect((await fetchBrainModels())[0].available).toBe(false);expect(fetcher).toHaveBeenCalledTimes(2);
});
it('retains existing read-failure fallback without launching any model request or keeping a failed flight',async()=>{
 const fetcher=vi.fn().mockRejectedValueOnce(new Error('metadata unavailable'));vi.stubGlobal('fetch',fetcher);
 const {fetchBrainModels}=await import('@/lib/models');const results=await Promise.all([fetchBrainModels(),fetchBrainModels()]);expect(results[0].length).toBeGreaterThan(0);expect(fetcher).toHaveBeenCalledOnce();
 fetcher.mockResolvedValueOnce(Response.json({models:[{id:'recovered-model',provider:'custom',available:true}]}));
 expect((await fetchBrainModels())[0].id).toBe('recovered-model');expect(fetcher.mock.calls.every(call=>String(call[0]).endsWith('/api/v1/models'))).toBe(true);
});
