import {visibleAnswerText} from './answer-display';
type RetryNotice={label:string;message:string};
const report:RetryNotice={label:'Retry report',message:'The report was not completed. Retry reads the sources again; your question is preserved.'};
const lookup:RetryNotice={label:'Retry lookup',message:'The saved call lookup was not completed. Retry checks the same request again.'};
const answer:RetryNotice={label:'Retry answer',message:'The source or evidence check was unavailable. Retry checks the same question again.'};
const normalize=(text:string)=>visibleAnswerText(text).replace(/’/g,"'").replace(/\s+/g,' ').trim();
// Exact server failure responses only. These are affordances, never recreated
// receipts, factual classifications, or automatic generation/retry instructions.
const failures=new Map<string,RetryNotice>([
 ['The company report could not be completed. Your question is still here. Retry the report or ask for a narrower period. No partial or zero total has been substituted.',report],
 ['The saved call-text lookup could not be completed. No niche list or zero count was substituted. Retry this call lookup; no Payroll or GHL report is needed.',lookup],
 ['The selected-call lookup could not be completed. Your analysis and writing brief is preserved. Retry this request; no call content or totals were inferred.',lookup],
 ['The authorized company guidance is temporarily unavailable. Your question and source scope are preserved. Please retry; no company claims or script have been generated from missing evidence.',answer],
 ["The evidence verification step is temporarily unavailable, so I couldn't confirm this answer. Please retry. This does not mean the requested information is absent from your records.",answer],
].map(([text,notice])=>[normalize(text as string),notice as RetryNotice]));

export function sourceFailureRetry(messages:readonly {role:string;content:string}[],events:readonly unknown[]=[]):RetryNotice|null{
 const latest=messages.at(-1);if(latest?.role!=='assistant')return null;
 const known=failures.get(normalize(latest.content));if(known)return known;
 // Current typed events remain supported, except scope questions that need an
 // answer rather than another identical request. Reloads use only exact text.
 const event=events.find(raw=>{const e=raw as {type?:unknown;retryable?:unknown;label?:unknown}|null;return e?.type==='report_error'&&e.retryable===true&&e.label!=='Report scope needs clarification';});
 return event?report:null;
}
