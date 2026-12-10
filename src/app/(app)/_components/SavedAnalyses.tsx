"use client";
import { useState } from 'react';
import { JobProgress } from './JobProgress';
import { readAuthorizedSavedAnalyses, type ResearchRun } from '@/lib/research-runs';

/** Legacy local IDs are untrusted. Fetch current authorization before revealing titles. */
export function SavedAnalyses({runs,onAttach}:{runs:ResearchRun[];onAttach:(job:{id:string;title:string})=>void}) {
  const [open,setOpen]=useState(false);
  const [loading,setLoading]=useState(false);
  const [jobs,setJobs]=useState<Array<{id:string;title:string}>>([]);
  async function show(){
    setOpen(true);setLoading(true);
    let legacy:unknown=[];
    try{legacy=JSON.parse(localStorage.getItem('practiscale:audits')??'[]');}catch{/* invalid legacy cache */}
    const legacyIds=Array.isArray(legacy)?legacy.map(row=>row&&typeof row.id==='string'?row.id:null).filter((id):id is string=>Boolean(id)):[];
    setJobs(await readAuthorizedSavedAnalyses([...runs.filter(run=>!run.preparing).map(run=>run.id),...legacyIds]));setLoading(false);
  }
  return <div className="mx-auto w-full max-w-3xl px-4 py-2 text-sm">
    <button type="button" className="text-muted-foreground underline" onClick={()=>open?setOpen(false):void show()}>{open?'Hide saved analyses':'Saved analyses'}</button>
    {open&&<section aria-label="Saved analyses" className="mt-3 space-y-3 rounded-xl border border-border bg-background p-4">
      <p className="text-xs text-muted-foreground">Only analyses your account can currently access are shown. Opening or hiding this list does not stop an agent.</p>
      {loading?<p role="status">Checking saved access…</p>:jobs.length===0?<p>No accessible saved analyses were found on this device.</p>:jobs.map(job=><div key={job.id}><JobProgress jobId={job.id} title={job.title}/><button type="button" className="mt-2 rounded-lg border border-border px-3 py-2 text-xs" onClick={()=>{onAttach(job);setOpen(false);}}>Attach to this chat</button></div>)}
      <button type="button" className="text-xs underline" disabled={loading} onClick={()=>void show()}>Refresh saved analyses</button>
    </section>}
  </div>;
}
