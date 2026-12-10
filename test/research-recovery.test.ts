import {afterEach,expect,it,vi} from 'vitest';
import {researchRequestWithRecovery} from '@/lib/research-recovery';
afterEach(()=>vi.useRealTimers());
const base=()=>({body:{action:'start',requestId:'persisted-id',query:'Original brief'},signal:new AbortController().signal,stage:'start' as const,onRetry:vi.fn()});
it('recovers transient preview failures automatically and reports the retry status',async()=>{
  vi.useFakeTimers();const options={...base(),stage:'preview' as const};
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({error:'Unavailable'},{status:503})).mockResolvedValueOnce(Response.json({error:'Busy'},{status:429})).mockResolvedValueOnce(Response.json({preview:{calls:11}}));
  const pending=researchRequestWithRecovery({...options,fetcher});await vi.advanceTimersByTimeAsync(3000);
  expect((await pending).data.preview.calls).toBe(11);expect(fetcher).toHaveBeenCalledTimes(3);
  expect(options.onRetry).toHaveBeenLastCalledWith('Retrying call selection automatically (2 of 2)…');
});
it('uses the identical saved request ID on transport recovery and never retries a genuine denial',async()=>{
  vi.useFakeTimers();const options=base();const fetcher=vi.fn().mockRejectedValueOnce(TypeError('network')).mockResolvedValueOnce(Response.json({job:{id:'saved'}}));
  const pending=researchRequestWithRecovery({...options,fetcher});await vi.advanceTimersByTimeAsync(900);await pending;
  expect(fetcher.mock.calls.map(call=>JSON.parse(call[1].body).requestId)).toEqual(['persisted-id','persisted-id']);
  for(const status of [400,401,403,409]){
    const denied=vi.fn().mockResolvedValue(Response.json({error:'Please clarify'},{status}));
    expect((await researchRequestWithRecovery({...base(),fetcher:denied})).response.status).toBe(status);expect(denied).toHaveBeenCalledOnce();
  }
});
it('stops after two retries and abandons a queued retry when the component leaves',async()=>{
  vi.useFakeTimers();const fetcher=vi.fn().mockResolvedValue(Response.json({error:'Unavailable'},{status:503}));
  const pending=researchRequestWithRecovery({...base(),fetcher});await vi.advanceTimersByTimeAsync(3000);expect((await pending).response.status).toBe(503);expect(fetcher).toHaveBeenCalledTimes(3);
  const cancel=new AbortController();const abandoned=researchRequestWithRecovery({...base(),signal:cancel.signal,fetcher});
  const rejection=expect(abandoned).rejects.toMatchObject({name:'AbortError'});await vi.advanceTimersByTimeAsync(1);cancel.abort();await rejection;await vi.advanceTimersByTimeAsync(5000);expect(fetcher).toHaveBeenCalledTimes(4);
});
