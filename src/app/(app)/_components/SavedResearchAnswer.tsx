"use client";
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {Markdown} from './Markdown';
import {copyMarkdown} from '@/lib/copy-format';
import {readSavedResearchAnswer,savedAnswerSections,SAVED_ANSWER_PREVIEW_CHARS} from '@/lib/saved-research-answer';
import {visibleAnswerText} from '@/lib/answer-display';

/** Full text lives in the authorized job, not in every chat POST/save. Seeds
 * come only from this chat's just-authorized progress response, never storage. */
export function SavedResearchAnswer({jobId,seed,status,autoLoad=true}:{jobId:string;seed?:string;status?:string;autoLoad?:boolean}){
 const sectionControl=useId(),sectionStatus=useId();
 const visibleSeed=useMemo(()=>seed&&seed.length<=SAVED_ANSWER_PREVIEW_CHARS?visibleAnswerText(seed):undefined,[seed]);
 const [result,setResult]=useState<{id:string;answer:string;partial:boolean}|null>(()=>visibleSeed?{id:jobId,answer:visibleSeed,partial:status==='partial'}:null);
 const resultRef=useRef(result);resultRef.current=result;
 const [error,setError]=useState(''),[retry,setRetry]=useState(0),[selected,setSelected]=useState(0),[copied,setCopied]=useState<'full'|'section'|null>(null),[opened,setOpened]=useState(autoLoad);
 useEffect(()=>{if(autoLoad)setOpened(true);},[autoLoad]);
 useEffect(()=>{setSelected(0);setCopied(null);},[jobId]);
 useEffect(()=>{
  const cancel=new AbortController();
  if(visibleSeed){setError('');setResult({id:jobId,answer:visibleSeed,partial:status==='partial'});return()=>cancel.abort();}
  // Evicting a parent seed must not refetch a full answer already read here.
  if(resultRef.current?.id===jobId)return()=>cancel.abort();
  if(!opened)return()=>cancel.abort();
  setError('');setCopied(null);
  setResult(null);
  void readSavedResearchAnswer(jobId,cancel.signal).then(value=>{if(!cancel.signal.aborted)setResult({id:jobId,...value});}).catch(reason=>{if(!cancel.signal.aborted)setError(reason instanceof Error?reason.message:'The saved answer could not be loaded.');});
  return()=>cancel.abort();
 },[jobId,visibleSeed,status,retry,opened]);
 const current=result?.id===jobId&&(!visibleSeed||result.answer===visibleSeed)?result:null;
 const sections=useMemo(()=>current?savedAnswerSections(current.answer):[],[current]);
 const index=Math.min(selected,Math.max(0,sections.length-1));
 function download(){if(!current)return;const url=URL.createObjectURL(new Blob([current.answer],{type:'text/markdown;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='saved-answer.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section aria-label="Full saved answer" className="mt-3 min-w-0 space-y-3">
  {!current&&!error&&(opened?<p role="status" className="text-sm text-muted-foreground">Loading the full saved answer…</p>:<button type="button" className="text-sm underline" onClick={()=>setOpened(true)}>Open full saved answer</button>)}
  {error&&<div role="alert" className="rounded-lg border border-warning/30 p-3 text-sm"><p>{error}</p><button type="button" className="mt-2 underline" onClick={()=>setRetry(value=>value+1)}>Retry loading saved answer</button></div>}
  {current&&<>
   {current.partial&&<p className="text-sm text-warning">This is a saved partial result. Processing is not currently running.</p>}
   <div className="flex flex-wrap gap-3 font-sans text-xs text-muted-foreground">
    <button type="button" className="underline" onClick={()=>void copyMarkdown(current.answer).then(ok=>setCopied(ok?'full':null)).catch(()=>setCopied(null))}>{copied==='full'?'Copied full answer':'Copy full answer'}</button>
    {sections.length>1&&<button type="button" className="underline" onClick={()=>void copyMarkdown(sections[index].content).then(ok=>setCopied(ok?'section':null)).catch(()=>setCopied(null))}>{copied==='section'?'Copied this section':'Copy this section'}</button>}
    <button type="button" className="underline" onClick={download}>Download full answer</button>
   </div>
   {sections.length>1&&<nav aria-label="Saved answer sections" className="flex min-w-0 flex-wrap items-center gap-2 font-sans text-xs">
    <button type="button" aria-label="Previous saved answer section" disabled={index===0} className="shrink-0 rounded-lg border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setSelected(value=>Math.max(0,value-1))}>Previous</button>
    <label htmlFor={sectionControl} className="sr-only">Saved answer section</label>
    <select id={sectionControl} aria-describedby={sectionStatus} className="min-w-0 max-w-full flex-1 rounded-lg border border-border bg-background px-2 py-1" value={index} onChange={event=>setSelected(Number(event.target.value))}>{sections.map((part,partIndex)=><option key={partIndex} value={partIndex}>{partIndex+1}. {part.title}</option>)}</select>
    <button type="button" aria-label="Next saved answer section" disabled={index===sections.length-1} className="shrink-0 rounded-lg border border-border px-2 py-1 disabled:opacity-40" onClick={()=>setSelected(value=>Math.min(sections.length-1,value+1))}>Next</button>
   </nav>}
   {sections.length>1&&<p id={sectionStatus} aria-live="polite" className="font-sans text-xs text-muted-foreground">Section {index+1} of {sections.length}. Copy and download include the entire saved answer.</p>}
   {sections[index]&&<Markdown content={sections[index].content}/>}
  </>}
  <a href={`/api/jobs/${encodeURIComponent(jobId)}?download=json`} className="inline-block font-sans text-xs text-muted-foreground underline">Download saved result and evidence</a>
 </section>;
}
