type RecoveryOptions = {
  body: Record<string, unknown>;
  signal: AbortSignal;
  stage: 'preview' | 'start';
  onRetry: (message: string) => void;
  fetcher?: typeof fetch;
};

function wait(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(new DOMException('Request abandoned','AbortError'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},delay);
    if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
  });
}

/** Retries only the interrupted phase. The caller supplies one persisted start
 * idempotency key; retrying never invents a new analysis or changes its scope. */
export async function researchRequestWithRecovery({body,signal,stage,onRetry,fetcher=fetch}:RecoveryOptions) {
  for(let attempt=0;attempt<3;attempt++){
    signal.throwIfAborted();
    try{
      const response=await fetcher('/api/jobs',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        signal:AbortSignal.any([signal,AbortSignal.timeout(stage==='preview'?60_000:115_000)]),
      });
      let data;
      try{data=await response.json();}catch(error){
        if(response.ok)throw error;
        data={error:stage==='preview'?'Call selection is temporarily unavailable.':'The saved start response could not be read.'};
      }
      if(![429,502,503,504].includes(response.status)||attempt===2)return {response,data};
    }catch(error){
      if(signal.aborted||attempt===2)throw error;
    }
    onRetry(stage==='preview'?`Retrying call selection automatically (${attempt+1} of 2)…`:`Recovering the saved start automatically (${attempt+1} of 2)…`);
    await wait(attempt===0?800:1800,signal);
  }
  throw Error('Saved analysis recovery exhausted.');
}
