"use client";
import { useEffect,useRef,useState } from 'react';
import { JobProgress } from './JobProgress';
import { readAuthorizedSavedAnalyses, type ResearchRun } from '@/lib/research-runs';

/** Legacy local IDs are untrusted. Fetch current authorization before revealing titles. */
export function SavedAnalyses({runs,onAttach,onShowScripts}:{runs:ResearchRun[];onAttach:(job:{id:string;title:string})=>void;onShowScripts?:()=>void}) {
  const [open,setOpen]=useState(false);
  const [loading,setLoading]=useState(false);
  const [jobs,setJobs]=useState<Array<{id:string;title:string}>>([]);
  const activeRead=useRef<AbortController|null>(null);
  useEffect(()=>()=>activeRead.current?.abort(),[]);
  function close(){activeRead.current?.abort();setLoading(false);setOpen(false);}
  async function show(){
    activeRead.current?.abort();const controller=new AbortController();activeRead.current=controller;setJobs([]);
    setOpen(true);setLoading(true);
    let legacy:unknown=[];
    try{legacy=JSON.parse(localStorage.getItem('practiscale:audits')??'[]');}catch{/* invalid legacy cache */}
    const legacyIds=Array.isArray(legacy)?legacy.map(row=>row&&typeof row.id==='string'?row.id:null).filter((id):id is string=>Boolean(id)):[];
    const rows=await readAuthorizedSavedAnalyses([...runs.filter(run=>!run.preparing).map(run=>run.id),...legacyIds],fetch,controller.signal);
    if(!controller.signal.aborted){setJobs(rows);setLoading(false);}
  }
  return <div className="mx-auto w-full max-w-3xl px-4 py-2 text-sm">
    <button type="button" aria-expanded={open} className="text-muted-foreground underline" onClick={()=>open?close():void show()}>{open?'Hide saved analyses':'Saved analyses'}</button>
    {open&&<section aria-label="Saved analyses" className="mt-3 max-h-[40dvh] space-y-3 overflow-y-auto rounded-xl border border-border bg-background p-4">
      {onShowScripts&&<button type="button" className="font-medium underline" onClick={()=>{close();onShowScripts();}}>Go to the latest scripts in this chat</button>}
      <p className="text-xs text-muted-foreground">Background analyses appear here. You can keep working with replies and drafts directly in this chat.</p>
      {loading?<p role="status">Checking saved access…</p>:jobs.length===0?<p>No background analyses to show on this device.</p>:jobs.map(job=><div key={job.id}>{runs.some(run=>run.id===job.id&&!run.hidden&&!run.preparing)?<div><p className="text-sm font-medium">{job.title}</p><p className="text-xs text-muted-foreground">Progress is already available in this chat’s Agents panel.</p></div>:<JobProgress jobId={job.id} title={job.title}/>}<button type="button" className="mt-2 rounded-lg border border-border px-3 py-2 text-xs" onClick={()=>{onAttach(job);close();}}>Attach to this chat</button></div>)}
      <button type="button" className="text-xs underline" disabled={loading} onClick={()=>void show()}>Refresh background analyses</button>
    </section>}
  </div>;
}
