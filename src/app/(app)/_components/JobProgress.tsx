"use client";

// Live progress card for a background deep-audit, shown right on the chat
// screen while the agents run. Polls /api/jobs/[id] until the job finishes,
// then renders the aggregated report summary.

import { createPortal } from 'react-dom';
import {HistoricalReport} from './HistoricalReport';
import {Markdown} from './Markdown';
import {liveVerifiedScripts, type VerifiedScript} from '@/lib/answer-status';
import { useEffect, useRef, useState } from "react";
import { Loader2, CheckCircle2, AlertTriangle, CircleDashed, Bot, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { jobCompletionPercent, savedJobStatusLabel, savedReportsRead, scriptProgress, visibleJobTasks } from '@/lib/job-progress';

interface Progress {
  verifiedScripts?:unknown[];
  job: {
    id: string;
    title: string;
    status: string;
    total_tasks: number;
    completed_tasks: number;
    failed_tasks: number;
    result: unknown;
    finished_at: string | null;
    started_at?: string | null;
    evidenceMode?: string | null;
    selectedCallCount?: number | null;
  };
  tasks: { idx: number; label: string; status: string;phase?:string;callCount?:number;reportsRead?:number }[];
}

interface Consultant { name: string; calls: number; avgScore: number | null }
interface ResearchResult {
  request?:string;deliverable?:string;deliverableError?:string;selectionLimitation?:string;totalCalls?:number;
  consultants?:Consultant[];reports?:Record<string,unknown[]>;
  coverage?:{complete:boolean;basis?:string;selectedCalls?:number;reportsRead?:number;analyzedCalls?:number;snapshotCalls?:number;segmentSummary?:{expected:number;verified:number;failed:number}};
}

const DONE = new Set(["completed", "partial", "failed", "canceled"]);

export function JobProgress({ jobId, title, onDismiss,onUseResult,onRetry,onCompleted,compactTarget,compactEligible=true,onStatus }: { jobId: string; title: string; compactTarget?:HTMLElement|null;compactEligible?:boolean;onStatus?:(id:string,status:string)=>void; onDismiss?: () => void;onUseResult?:(request:string,answer:string,jobId:string)=>void;onCompleted?:(request:string,answer:string,jobId:string)=>void;onRetry?:(request:string)=>void }) {
  const [p, setP] = useState<Progress | null>(null);
  const [checked,setChecked]=useState<{jobId:string;items:VerifiedScript[]}|null>(null);
  const showInChat=!!compactTarget&&compactEligible;
  const [error, setError] = useState<string | null>(null);
  const [checking,setChecking]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const [checkedAt,setCheckedAt]=useState<string|null>(null);
  const [details,setDetails]=useState<{identity:string;result:ResearchResult|null}|null>(null);
  const [detailsBusy,setDetailsBusy]=useState(false);
  const [detailsError,setDetailsError]=useState<string|null>(null);
  const detailsRequest=useRef<AbortController|null>(null);
  const [stopping,setStopping]=useState(false);
  const [stopNotice,setStopNotice]=useState('');
  const attached=useRef<{jobId:string;answer:string}|null>(null);

  useEffect(() => {
    let active=true;
    const cancel=new AbortController();
    let seen=0;
    setChecked(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      if(!active)return;
      setChecking(true);
      try {
        const suffix=showInChat?'?scriptsSeen='+seen:'';
        const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}${suffix}`, { signal: AbortSignal.any([cancel.signal,AbortSignal.timeout(15_000)]), cache: 'no-store' });
        const json = (await res.json().catch(() => ({}))) as Progress & { error?: string };
        if (!res.ok) {
          if(!active)return;
          setError(json.error ?? "Progress unavailable.");
          if(![401,403,404].includes(res.status))timer=setTimeout(poll,5000);
          else setChecked(null);
          return;
        }
        if(!active)return;
        if(!json.job||json.job.id!==jobId||typeof json.job.status!=='string'||!Array.isArray(json.tasks))throw Error('Invalid saved progress');
        setError(null);setP(json);setCheckedAt(new Date().toISOString());
        if (DONE.has(json.job.status)){setChecked(null);return;}
        if(showInChat&&Array.isArray(json.verifiedScripts)){
          const items=liveVerifiedScripts(json.verifiedScripts);
          seen=items.length;
          setChecked({jobId,items});
        }
      } catch {
        if (active) setError('Connection interrupted. Reconnecting to saved progress…');
      } finally {
        if(active)setChecking(false);
      }
      if (active) timer = setTimeout(poll, 3000);
    }
    poll();
    return () => {
      active=false;cancel.abort();detailsRequest.current?.abort();
      if (timer) clearTimeout(timer);
    };
  }, [jobId,refresh,showInChat]);

  const job = p?.job;
  const total = job?.total_tasks ?? 0;
  const done = (job?.completed_tasks ?? 0) + (job?.failed_tasks ?? 0);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const finished = job ? DONE.has(job.status) : false;
  const summary=(job?.result??null) as ResearchResult|null;
  const identity=jobId+':'+(job?.status??'')+':'+(job?.finished_at??'');
  const reportsLoaded=details?.identity===identity;
  const result=reportsLoaded?details.result:summary;
  const attachesToChat=job?.status==='completed'&&Boolean(onCompleted);
  const savedSource=job?.evidenceMode==='saved_scoring'||result?.coverage?.basis==='saved_scoring_reports';
  const savedCoverage=savedSource?{basis:'saved_scoring_reports',reportsRead:result?.coverage?.reportsRead??savedReportsRead(p?.tasks??[]),selectedCalls:result?.coverage?.selectedCalls??job?.selectedCallCount??0}:result?.coverage;
  const savedCount=savedCoverage?.reportsRead??0,selectedCount=savedCoverage?.selectedCalls??0;
  const activeTask=p?.tasks.find(task=>task.status==='running');
  const activeLabel=activeTask?.label.toLowerCase()??'';
  const series=finished?undefined:scriptProgress(p?.tasks??[]);
  const phase=series?.label??(activeTask?.phase==='saved_reports'?'Reading saved Scoring reports':/verif|checking.*answer|review.*draft/.test(activeLabel)?'Checking answer':/writ|compos|draft/.test(activeLabel)?'Writing':/semantic|canonical|concern|group/.test(activeLabel)?'Reviewing concerns':/read call|transcript|segment/.test(activeLabel)?'Reading calls':'Processing');
  useEffect(()=>{if(job?.status)onStatus?.(jobId,job.status);},[jobId,job?.status,onStatus]);
  useEffect(()=>{
    if(job?.status!=='completed'||!summary?.deliverable||!onCompleted||(attached.current?.jobId===jobId&&attached.current.answer===summary.deliverable))return;
    attached.current={jobId,answer:summary.deliverable};
    onCompleted(summary.request??title,summary.deliverable,jobId);
  },[job?.status,summary?.deliverable,summary?.request,jobId,title,onCompleted]);
  async function stopAgent(){
    if(stopping||!job||DONE.has(job.status))return;
    setStopping(true);setStopNotice('');
    try{
      const response=await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`,{method:'POST',signal:AbortSignal.timeout(30_000)});
      const data=await response.json();
      if(!response.ok||data.job?.id!==jobId)throw Error(data.error??'Stop could not be confirmed.');
      setStopNotice(data.job.status==='canceled'?'Stopped. A provider request already in flight may finish; no subsequent processing phases will start.':'This analysis has already finished. Checking its saved result.');
      setRefresh(value=>value+1);
    }catch(error){setStopNotice(error instanceof Error?error.message:'Stop could not be confirmed. Check saved progress before retrying.');}
    finally{setStopping(false);}
  }
  async function loadDetails(){
    if(!job||detailsBusy||reportsLoaded)return;
    const cancel=new AbortController();detailsRequest.current?.abort();detailsRequest.current=cancel;
    setDetailsBusy(true);setDetailsError(null);
    try{
      const response=await fetch(`/api/jobs/${encodeURIComponent(jobId)}?view=report`,{cache:'no-store',signal:AbortSignal.any([cancel.signal,AbortSignal.timeout(30_000)])});
      const data=await response.json();
      if(!response.ok||data.job?.id!==jobId)throw Error(data.error??'Saved analysis details are unavailable.');
      if(data.job.status!==job.status||data.job.finished_at!==job.finished_at){
        if(!cancel.signal.aborted){setDetailsError('The saved job changed while details loaded. Checking its current status…');setRefresh(value=>value+1);}
        return;
      }
      if(!cancel.signal.aborted)setDetails({identity,result:data.job.result??null});
    }catch(error){if(!cancel.signal.aborted)setDetailsError(error instanceof Error?error.message:'Saved analysis details are unavailable.');}
    finally{if(detailsRequest.current===cancel)setDetailsBusy(false);}
  }

  return (
    <>
    {compactTarget&&compactEligible&&!finished&&!error&&job?.id===jobId&&checked?.jobId===jobId&&checked.items.length>0&&createPortal(
      <div aria-label="Verified scripts from this chat" className="mt-5 divide-y divide-border">
        {checked.items.map(item=>(
          <section key={item.number} aria-label={`Verified script ${item.number} of ${item.total}`} className="py-5">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <CheckCircle2 size={14} className="text-accent" aria-hidden />
              Verified · Script {item.number} of {item.total}
            </div>
            <Markdown content={item.text}/>
          </section>
        ))}
      </div>,compactTarget)}
    {compactTarget&&compactEligible&&!finished&&createPortal(<div role="status" aria-label="Agents live status" className="mt-4 flex items-center gap-2 border-t border-border py-3 text-sm text-muted-foreground"><Loader2 size={14} className="shrink-0 animate-spin text-accent"/><span className="min-w-0 flex-1">{error?"Reconnecting to saved progress…":!job?"Checking saved progress…":job.status==='queued'?'Waiting for a worker':phase}{savedSource&&job?` · ${savedCount}/${selectedCount} reports read`:null}</span>{job&&<button type="button" disabled={stopping} onClick={()=>void stopAgent()} className="shrink-0 rounded-lg border border-border px-2 py-1 text-xs">{stopping?'Stopping…':'Stop agent'}</button>}</div>,compactTarget)}
    <div className="rounded-xl border border-border bg-surface p-3">
      <div className="flex items-center gap-2.5">
        <span
          className={cn(
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
            finished ? "bg-accent/15 text-accent" : "bg-accent/10 text-accent"
          )}
        >
          {finished ? (
            (job?.status === "failed"||job?.status === "partial"||job?.status === "canceled") ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />
          ) : (
            <Bot size={14} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium leading-5">{title || job?.title || "Deep audit"}</p>
          <p className="text-xs leading-4 text-muted-foreground">
            {error
              ? error
              : !job
                ? "Checking saved progress…"
                : finished
                  ? savedJobStatusLabel(job.status,savedCoverage,result?.totalCalls)
                  : job.status==='queued'?'Queued — waiting for a worker':savedSource?`${savedCount} of ${selectedCount} saved Scoring reports read`:`Processing — ${done} of ${total} tasks processed`}
          </p>
        </div>
        {!finished && !error && <Loader2 size={16} className="mr-1.5 shrink-0 animate-spin text-muted-foreground" />}
        {job&&!finished&&<button type="button" disabled={stopping} onClick={()=>void stopAgent()} className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-50">{stopping?'Stopping…':'Stop agent'}</button>}
        {(finished || error) && onDismiss && (
          <button
            type="button"
            aria-label="Dismiss"
            onClick={onDismiss}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X size={14} />
          </button>
        )}
      </div>
      {savedSource&&<p className="mt-2 text-xs text-muted-foreground">Uses the Scoring app’s saved reports and scorecards.</p>}
      {stopNotice&&<p role="status" className="mt-2 text-xs text-muted-foreground">{stopNotice}</p>}
      {!finished&&(activeTask||series)&&<div className="mt-3 rounded-lg bg-accent/5 p-3" role="status"><p className="text-sm font-medium">{phase}</p><p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">{series?'Each script is saved and checked separately. You can keep chatting.':activeTask?.label}</p></div>}

      {error&&job&&<p className="mt-2 text-xs text-muted-foreground">Showing the last saved status: {savedJobStatusLabel(job.status,summary?.coverage,summary?.totalCalls)}. A connection error does not establish whether background work has stopped.</p>}
      {checkedAt&&<p className="mt-2 text-xs text-muted-foreground">Status checked <time dateTime={checkedAt}>{new Date(checkedAt).toLocaleTimeString()}</time></p>}

      {/* Progress bar */}
      {job && total > 0 && (
        <div role="progressbar" aria-label={series?'Scripts verified':savedSource?'Saved Scoring reports read':finished ? 'Fully analyzed calls' : 'Saved processing tasks'} aria-valuenow={series?.percent??jobCompletionPercent(finished, pct, savedCoverage)} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className={cn("h-full rounded-full transition-all", job.status === "failed" ? "bg-danger" : job.status === "partial" ? "bg-warning" : "bg-accent")}
            style={{ width: `${series?.percent??jobCompletionPercent(finished, pct, savedCoverage)}%` }}
          />
        </div>
      )}

      {/* Agent/task chips while running */}
      {p && !finished && p.tasks.length > 0 && (
        <ul className="mt-3 grid grid-cols-1 gap-x-3 gap-y-1.5 ">
          {visibleJobTasks(p.tasks).map((t) => (
            <li key={t.idx} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {t.status === "completed" ? (
                <CheckCircle2 size={14} className="shrink-0 text-accent" />
              ) : t.status === "running" ? (
                <Loader2 size={14} className="shrink-0 animate-spin text-accent" />
              ) : t.status === "failed" ? (
                <AlertTriangle size={14} className="shrink-0 text-danger" />
              ) : (
                <CircleDashed size={14} className="shrink-0" />
              )}
              <span className={t.status==='running'?'whitespace-pre-wrap break-words':'truncate'}>{t.label}</span>
            </li>
          ))}
          {p.tasks.length > 12 && <li className="pl-5 text-xs text-muted-foreground">+{p.tasks.length - 12} more…</li>}
        </ul>
      )}

      {finished&&result?.selectionLimitation&&<p className="mt-3 text-sm text-muted-foreground">{result.selectionLimitation}</p>}
      {finished&&result?.deliverable&&!attachesToChat&&<div className="mt-4"><Markdown content={result.deliverable}/></div>}
      {finished&&result?.deliverable&&attachesToChat&&<p className="mt-3 text-sm text-accent">Completed result is available in this chat for follow-ups.</p>}
      {finished&&result?.deliverable&&onUseResult&&!attachesToChat&&<button type="button" className="mt-3 rounded-lg border border-border px-3 py-2 text-sm" onClick={()=>onUseResult(result.request??title,result.deliverable!,jobId)}>Continue with this result in chat</button>}
      {finished&&result?.deliverableError&&<p role="alert" className="mt-3 text-sm text-danger">{result.deliverableError}</p>}
      {finished&&job?.status!=='completed'&&<p className="mt-3 text-sm text-warning">This saved job is not currently running. Its evidence is retained. Checking status does not restart analysis.</p>}
      {summary?.coverage?.segmentSummary&&<p className="mt-3 text-sm text-muted-foreground">{summary.coverage.segmentSummary.verified} of {summary.coverage.segmentSummary.expected} transcript segments verified · {summary.coverage.segmentSummary.failed} unsuccessful.</p>}
      {(finished||error)&&<div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={checking} onClick={()=>setRefresh(value=>value+1)} className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">{checking?'Checking saved status…':'Check saved status'}</button>
        <a className="text-sm text-accent underline" href={`/api/jobs/${encodeURIComponent(jobId)}?download=json`}>Download saved evidence</a>
        {finished&&!reportsLoaded&&<button type="button" disabled={detailsBusy} onClick={()=>void loadDetails()} className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">{detailsBusy?'Loading saved details…':'Show saved analysis details'}</button>}
      </div>}
      {finished&&job?.status==='partial'&&result?.request&&onRetry&&<div className="mt-3"><button type="button" className="rounded-lg border border-border px-3 py-2 text-sm" onClick={()=>onRetry(result.request!)}>Start a new analysis</button><p className="mt-1 text-xs text-muted-foreground">Starts a separate job. This saved result is retained; the action does not resume its checkpoints.</p></div>}
      {detailsError&&<p role="alert" className="mt-3 text-sm text-danger">{detailsError}</p>}
      {finished&&!reportsLoaded&&<p className="mt-2 text-xs text-muted-foreground">Detailed reports are loaded only when opened; missing tables in this progress view do not mean there are no findings.</p>}
      {finished&&reportsLoaded&&(result?.reports||result?.coverage?.basis==='saved_scoring_reports')&&<HistoricalReport result={result} jobId={jobId}/>}
      {/* Report summary when finished */}
      {finished && result?.consultants && result.consultants.length > 0 && (
        <div className="mt-3 overflow-hidden rounded-xl border border-border">
          <table className="w-full text-[13px] leading-5">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-3 py-2 text-left font-medium">Consultant</th>
                <th className="px-3 py-2 text-right font-medium">Calls</th>
                <th className="px-3 py-2 text-right font-medium">Avg score</th>
              </tr>
            </thead>
            <tbody>
              {result.consultants.map((c) => (
                <tr key={c.name} className="border-t border-border">
                  <td className="px-3 py-2">{c.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.calls}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.avgScore ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
    </>
  );
}
