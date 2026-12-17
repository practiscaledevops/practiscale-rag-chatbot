"use client";
import {useEffect,useState} from "react";
import {Check} from "lucide-react";
import type {VerifiedScript} from "@/lib/answer-status";

export function VerifiedScriptProgress({ready,onSelect}:{
  ready:readonly VerifiedScript[];
  onSelect:(number:number)=>void;
}){
  const total=ready[0]?.total;
  if(!total)return null;
  const verified=new Set(ready.map(script=>script.number));
  // Keep navigation compact for long series. The full text stays in the thread.
  const numbers=total<=12?Array.from({length:total},(_,i)=>i+1):ready.slice(-6).map(script=>script.number);
  return <div className="mt-4 space-y-2 border-t border-border pt-3">
    <p role="status" aria-live="polite" aria-atomic="true" aria-label="Script series progress" className="text-sm text-muted-foreground">
      {verified.size} of {total} verified · {verified.size===total?"Saving in order…":"Working on the remaining scripts…"}
    </p>
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jump to a verified script">
      {numbers.map(n=><button key={n} type="button" disabled={!verified.has(n)}
        aria-label={verified.has(n)?`Read verified script ${n}`:`Script ${n} pending`}
        className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-foreground enabled:hover:bg-accent/10 focus-visible:ring-2 focus-visible:ring-accent disabled:text-muted-foreground"
        onClick={()=>onSelect(n)}>
        {verified.has(n)&&<Check size={14} className="text-accent" aria-hidden />}Script {n}
      </button>)}
    </div>
  </div>;
}
/** Series-only continuation status; stopped/finished turns never retain it. */
export function StreamingSeriesProgress({busy,hasAnswerText,label,seriesProgress}:{busy:boolean;hasAnswerText:boolean;label:string|null;seriesProgress:boolean}){
 return busy&&hasAnswerText&&seriesProgress&&label?<p role="status" aria-live="polite" aria-label="Script series progress" className="mt-3 text-xs text-muted-foreground">{label}</p>:null;
}
/** Elapsed time is observation, never a fabricated completion percentage. */
export function AnswerProgress({ label, pendingHint = "Your question will stay here if the request is interrupted." }: { label: string | null; pendingHint?: string }) {
 const [seconds,setSeconds]=useState(0);
 useEffect(()=>{const start=Date.now();const timer=setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),1000);return()=>clearInterval(timer);},[]);
 return <div className="space-y-1 text-sm text-muted-foreground">
  <p role="status" aria-live="polite">{label??"Waiting for the Brain to respond"}</p>
  <p className="text-xs"><span aria-live="off">{seconds}s elapsed.</span> {seconds>=15?"Still waiting for a complete response. You can stop this request below.":pendingHint}</p>
 </div>;
}
