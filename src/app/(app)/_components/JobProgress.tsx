"use client";

// Live progress card for a background deep-audit, shown right on the chat
// screen while the agents run. Polls /api/jobs/[id] until the job finishes,
// then renders the aggregated report summary.

import {HistoricalReport} from './HistoricalReport';
import {Markdown} from './Markdown';
import { useEffect, useRef, useState } from "react";
import { Loader2, CheckCircle2, AlertTriangle, CircleDashed, Bot, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { jobCompletionPercent, visibleJobTasks } from '@/lib/job-progress';

interface Progress {
  job: {
    id: string;
    title: string;
    status: string;
    total_tasks: number;
    completed_tasks: number;
    failed_tasks: number;
    result: unknown;
    finished_at: string | null;
  };
  tasks: { idx: number; label: string; status: string }[];
}

interface Consultant { name: string; calls: number; avgScore: number | null }

const DONE = new Set(["completed", "partial", "failed", "canceled"]);

export function JobProgress({ jobId, title, onDismiss,onUseResult,onRetry }: { jobId: string; title: string; onDismiss?: () => void;onUseResult?:(request:string,answer:string,jobId:string)=>void;onRetry?:(request:string)=>void }) {
  const [p, setP] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stopped = useRef(false);

  useEffect(() => {
    stopped.current = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const res = await fetch(`/api/jobs/${jobId}`, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
        const json = (await res.json().catch(() => ({}))) as Progress & { error?: string };
        if (!res.ok) {
          if(stopped.current)return;
          setError(json.error ?? "Progress unavailable.");
          if(![401,403,404].includes(res.status))timer=setTimeout(poll,5000);
          return;
        }
        if(stopped.current)return;
        setError(null);setP(json);
        if (DONE.has(json.job.status)) return; // finished — stop polling
      } catch {
        if (!stopped.current) setError('Connection interrupted. Reconnecting to saved progress…');
      }
      if (!stopped.current) timer = setTimeout(poll, 3000);
    }
    poll();
    return () => {
      stopped.current = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId]);

  const job = p?.job;
  const total = job?.total_tasks ?? 0;
  const done = (job?.completed_tasks ?? 0) + (job?.failed_tasks ?? 0);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const finished = job ? DONE.has(job.status) : false;
  const result = (job?.result ?? null) as { request?:string;deliverable?:string;deliverableError?:string;selectionLimitation?:string;totalCalls?: number; consultants?: Consultant[];reports?:Record<string,unknown[]>;coverage?:{complete:boolean;analyzedCalls:number;snapshotCalls:number} } | null;

  return (
    <div className="rounded-xl border border-border bg-surface p-4">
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
                ? "Starting…"
                : finished
                  ? result?.coverage?`${job.status==='completed'?'Completed':'Partial'} — ${result.coverage.analyzedCalls} of ${result.coverage.snapshotCalls} calls fully analyzed`:`Done — ${result?.totalCalls ?? "?"} calls analysed across ${result?.consultants?.length ?? "?"} consultants`
                  : `Processing — ${done} of ${total} tasks processed`}
          </p>
        </div>
        {!finished && !error && <Loader2 size={16} className="mr-1.5 shrink-0 animate-spin text-muted-foreground" />}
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

      {/* Progress bar */}
      {job && total > 0 && (
        <div role="progressbar" aria-label={finished ? 'Fully analyzed calls' : 'Saved processing tasks'} aria-valuenow={jobCompletionPercent(finished, pct, result?.coverage)} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className={cn("h-full rounded-full transition-all", job.status === "failed" ? "bg-danger" : job.status === "partial" ? "bg-warning" : "bg-accent")}
            style={{ width: `${jobCompletionPercent(finished, pct, result?.coverage)}%` }}
          />
        </div>
      )}

      {/* Agent/task chips while running */}
      {p && !finished && p.tasks.length > 0 && (
        <ul className="mt-3 grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-2">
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
              <span className="truncate">{t.label}</span>
            </li>
          ))}
          {p.tasks.length > 12 && <li className="pl-5 text-xs text-muted-foreground">+{p.tasks.length - 12} more…</li>}
        </ul>
      )}

      {finished&&result?.selectionLimitation&&<p className="mt-3 text-sm text-muted-foreground">{result.selectionLimitation}</p>}
      {finished&&result?.deliverable&&<div className="mt-4"><Markdown content={result.deliverable}/></div>}
      {finished&&result?.deliverable&&onUseResult&&<button type="button" className="mt-3 rounded-lg border border-border px-3 py-2 text-sm" onClick={()=>onUseResult(result.request??title,result.deliverable!,jobId)}>Continue with this result in chat</button>}
      {finished&&result?.deliverableError&&<p role="alert" className="mt-3 text-sm text-danger">{result.deliverableError}</p>}
      {finished&&job?.status==='partial'&&result?.request&&onRetry&&<button type="button" className="mt-3 rounded-lg border border-border px-3 py-2 text-sm" onClick={()=>onRetry(result.request!)}>Retry analysis with automatic processing</button>}
      {finished&&result?.reports&&<HistoricalReport result={result} jobId={jobId}/>}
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
  );
}
