"use client";
import { useEffect, useRef, useState } from 'react';
import { parseOptions } from '@/lib/chat-format';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';

interface ResearchPreview {
  calls: number;
  note: string;
  workflow?: string;
  selectionLimitation?: string;
}

export function HistoricalAuditDialog({ query, timeZone, onClose, onStarted, requestId: savedRequestId, conversationId, originTurnId, onClarification }: {
  requestId?: string;
  conversationId?: string;
  originTurnId?: string;
  onClarification?: (question: string, answer: string) => void;
  query: string;
  timeZone: string | undefined;
  onClose: () => void;
  onStarted: (job: { id: string; title: string }) => void;
}) {
  const [other, setOther] = useState('');
  const [effectiveQuery, setEffectiveQuery] = useState(query);
  const [selectionNeeded, setSelectionNeeded] = useState(false);
  const [preview, setPreview] = useState<ResearchPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [initialRequestId] = useState(() => savedRequestId ?? crypto.randomUUID());
  const requestId = useRef(initialRequestId);
  const started = useRef(false);
  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;

  useEffect(() => {
    const cancel = new AbortController();
    setPreview(null);
    setError('');
    setSelectionNeeded(false);
    setBusy(false);
    started.current = false;
    async function prepare() {
      let requestedStart=false;
      try {
        const response = await fetch('/api/jobs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: effectiveQuery, timeZone, action: 'preview', conversationId, originTurnId }), signal: AbortSignal.any([cancel.signal,AbortSignal.timeout(60_000)]),
        });
        const data = await response.json();
        if (cancel.signal.aborted) return;
        if (!response.ok || !data.preview) {
          setSelectionNeeded(response.status === 409 && /recording times/i.test(data.error ?? ''));
          throw Error(data.error ?? 'Call selection is temporarily unavailable.');
        }
        setPreview(data.preview);
        if (!data.preview.calls) throw Error('No authorized calls match this selection. Update the request to choose another consultant or period.');
        if (started.current) return;
        started.current = true;
        requestedStart=true;
        setBusy(true);
        // The user's analysis request already authorizes starting. A stable ID
        // lets a retry find the same saved job after a response is interrupted.
        const startResponse = await fetch('/api/jobs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: effectiveQuery, timeZone, action: 'start', budgetMode: 'automatic', requestId: requestId.current, conversationId, originTurnId }),
          signal: AbortSignal.any([cancel.signal,AbortSignal.timeout(115_000)]),
        });
        const result = await startResponse.json();
        if (cancel.signal.aborted) return;
        if (!startResponse.ok || !result.job) throw Error(result.error ?? 'Could not start analysis. Retry to recover the saved request.');
        onStartedRef.current(result.job);
      } catch (error) {
        if (!cancel.signal.aborted) setError(error instanceof Error&&/Timeout|Abort/.test(error.name)
          ? requestedStart?'The start response took too long. Your request may already be saved. Retry to check the same request without starting a duplicate.':'The call-selection check took too long. Retry to check the selection again.'
          : error instanceof Error ? error.message : 'Could not prepare analysis.');
      } finally {
        if (!cancel.signal.aborted) setBusy(false);
      }
    }
    void prepare();
    return () => cancel.abort();
  }, [effectiveQuery, timeZone, retry]);

  const clarification = parseOptions(error);
  return <section role="region" aria-label="Preparing call analysis" className="mt-4 w-full rounded-2xl border border-border bg-background p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">{error ? <AlertTriangle size={20} /> : <Loader2 size={20} className="animate-spin" />}</span>
        <div><h2  className="text-lg font-semibold">Preparing your call analysis</h2><p className="mt-1 text-sm text-muted-foreground">Your request and deliverables are preserved.</p></div>
      </div>
      <div role="status" aria-live="polite" className="mt-5 rounded-xl border border-border bg-surface-muted/40 p-4">
        <p className="flex items-center gap-2 text-sm">{preview ? <CheckCircle2 size={16} className="text-accent" /> : error?<AlertTriangle size={16}/>:<Loader2 size={16} className="animate-spin" />}{preview ? preview.calls.toLocaleString() + ' authorized calls selected' : error?'Call selection has not been confirmed.':'Checking the call selection…'}</p>
        {busy && <p className="mt-3 flex items-center gap-2 text-sm"><Loader2 size={16} className="animate-spin text-accent" />Saving tasks and starting analysis…</p>}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Transcripts are analyzed in saved segments, then your requested result is composed and verified. Processing capacity is allocated automatically; account access and spending settings still apply.</p>
      {preview?.selectionLimitation && <p className="mt-3 text-sm text-warning">{preview.selectionLimitation}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl bg-danger/5 p-3 text-sm text-danger">{error}</p>}
      {selectionNeeded && <button type="button" className="mt-3 w-full rounded-lg border border-border px-3 py-2 text-sm" onClick={() => {
        requestId.current = crypto.randomUUID();
        setEffectiveQuery(query + '\nSelection policy: verified recording times only; exclude calls without verified recording times.');
      }}>Use calls with verified recording times only</button>}
      {clarification.options.length > 0 && onClarification && <div className="mt-3 space-y-2" aria-label="Clarify call selection">
        <div className="flex flex-wrap gap-2">{clarification.options.map(option => <button key={option} type="button" className="rounded-lg border border-border px-3 py-2 text-sm" onClick={() => onClarification(clarification.text, option)}>{option}</button>)}</div>
        <form onSubmit={event => { event.preventDefault(); if(other.trim())onClarification(clarification.text, other.trim()); }} className="flex gap-2"><input aria-label="Other answer" placeholder="Other — write your answer" value={other} onChange={event=>setOther(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"/><button disabled={!other.trim()} className="rounded-lg border border-border px-3 py-2 text-sm">Send</button></form>
      </div>}
      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">No GHL records are changed.</p>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Hide preparation</button>
          {error && !selectionNeeded && <button type="button" onClick={() => setRetry(value => value + 1)} className="rounded-lg bg-accent px-4 py-2 text-sm text-white">Retry analysis</button>}
        </div>
      </div>
  </section>;
}
