"use client";
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { researchRequestWithRecovery } from '@/lib/research-recovery';
import { parseOptions } from '@/lib/chat-format';
import { AlertTriangle, Loader2 } from 'lucide-react';

export function HistoricalAuditDialog({ query, timeZone, onClose, onStarted, requestId: savedRequestId, conversationId, originTurnId, onClarification, history, compactTarget }: {
  compactTarget?: HTMLDivElement | null;
  history?: {role: 'user'|'assistant'|'system';content:string;createdAt?:string}[];
  requestId?: string;
  conversationId?: string;
  originTurnId?: string;
  onClarification?: (question: string, answer: string) => void;
  query: string;
  timeZone: string | undefined;
  onClose: () => void;
  onStarted: (job: { id: string; title: string }) => void;
}) {
  const [recovery, setRecovery] = useState('');
  const [other, setOther] = useState('');
  const [effectiveQuery, setEffectiveQuery] = useState(query);
  const [selectionNeeded, setSelectionNeeded] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [initialRequestId] = useState(() => savedRequestId ?? crypto.randomUUID());
  const requestId = useRef(initialRequestId);
  const historyRef=useRef(history);historyRef.current=history;
  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;

  useEffect(() => {
    const cancel = new AbortController();
    setRecovery('');
    setError('');
    setSelectionNeeded(false);
    async function prepare() {
      try {
        // Start performs authorization, selection and ambiguity checks itself.
        // A separate preview would read the roster twice and could select a
        // different set when a new report arrives between requests.
        const {response,data}=await researchRequestWithRecovery({
          body:{query:effectiveQuery,timeZone,action:'start',budgetMode:'automatic',
            requestId:requestId.current,conversationId,originTurnId,history:historyRef.current},
          signal:cancel.signal,stage:'start',onRetry:setRecovery,
        });
        if (cancel.signal.aborted) return;
        if (!response.ok || !data.job?.id) {
          setSelectionNeeded(response.status === 409 && /recording times/i.test(data.error ?? ''));
          throw Error(data.error ?? 'Could not start analysis. Retry to recover the saved request.');
        }
        onStartedRef.current(data.job);
      } catch (error) {
        if (!cancel.signal.aborted) setError(error instanceof Error&&/Timeout|Abort/.test(error.name)
          ? 'The start response took too long. Retry to check the same saved request without starting a duplicate.'
          : error instanceof Error ? error.message : 'Could not prepare analysis.');
      } finally {
        if (!cancel.signal.aborted) setRecovery('');
      }
    }
    void prepare();
    return () => cancel.abort();
  }, [effectiveQuery, timeZone, retry]);

  const clarification = parseOptions(error);
  const compact = compactTarget && createPortal(
    error ? <div role="alert" className="mt-4 rounded-xl border border-border px-4 py-3 text-sm">
      <p>{clarification.text || error}</p>
      {selectionNeeded || clarification.options.length ? <p className="mt-1">Choose an option in Agents working or reply below.</p> :
        <button type="button" onClick={()=>setRetry(value=>value+1)} className="mt-2 rounded-lg border border-border px-3 py-1.5">Retry analysis</button>}
    </div> : <p role="status" className="mt-4 flex items-center gap-2 py-3 text-sm text-muted-foreground">
      <Loader2 size={14} className="animate-spin text-accent"/>{recovery || 'Checking the selected calls…'}
    </p>, compactTarget);
  return <section role="region" aria-label="Preparing call analysis" className="mt-4 w-full rounded-2xl border border-border bg-background p-5">
      {compact}
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">{error ? <AlertTriangle size={20} /> : <Loader2 size={20} className="animate-spin" />}</span>
        <div><h2  className="text-lg font-semibold">Preparing your call analysis</h2><p className="mt-1 text-sm text-muted-foreground">Your request and deliverables are preserved.</p></div>
      </div>
      <div role="status" aria-live="polite" className="mt-5 rounded-xl border border-border bg-surface-muted/40 p-4">
        <p className="flex items-center gap-2 text-sm">{error?<AlertTriangle size={16}/>:<Loader2 size={16} className="animate-spin" />}{error?'Call selection has not been confirmed.':'Checking access and starting your analysis…'}</p>
        {recovery&&<p className="mt-3 text-sm text-muted-foreground">{recovery}</p>}
      </div>
      {!error && <p className="mt-4 text-sm text-muted-foreground">I’m checking the selected calls, then I’ll prepare and verify your result. You can keep chatting while this runs.</p>}
      {error && <p role="alert" className="mt-3 rounded-xl bg-danger/5 p-3 text-sm text-danger">{error}</p>}
      {selectionNeeded && <button type="button" className="mt-3 w-full rounded-lg border border-border px-3 py-2 text-sm" onClick={() => {
        requestId.current = crypto.randomUUID();
        setEffectiveQuery(query + '\nSelection policy: verified recording times only; exclude calls without verified recording times.');
      }}>Use calls with verified recording times only</button>}
      {clarification.options.length > 0 && onClarification && <div className="mt-3 space-y-2" aria-label="Clarify call selection">
        <div className="flex flex-wrap gap-2">{clarification.options.map(option => <button key={option} type="button" className="rounded-lg border border-border px-3 py-2 text-sm" onClick={() => onClarification(clarification.text, option)}>{option}</button>)}</div>
        <form onSubmit={event => { event.preventDefault(); if(other.trim())onClarification(clarification.text, other.trim()); }} className="flex gap-2"><input aria-label="Other answer" placeholder="Other — write your answer" value={other} onChange={event=>setOther(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"/><button disabled={!other.trim()} className="rounded-lg border border-border px-3 py-2 text-sm">Send</button></form>
      </div>}
      <div className="mt-5 flex items-center justify-end gap-3">
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Hide preparation</button>
          {error && !selectionNeeded && <button type="button" onClick={() => setRetry(value => value + 1)} className="rounded-lg bg-accent px-4 py-2 text-sm text-white">Retry analysis</button>}
        </div>
      </div>
  </section>;
}
