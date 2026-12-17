import {fallbackReceipt} from './fallback-receipt';

/** Historical display only. Never use a receipt for authorization, billing or
 * current source facts. Unknown fields (including prompts/keys/grants) drop. */
export type ResponseMetadata={version:1;capturedAt:string;answerSha256:string;assistantMessageId?:string;receipt?:Record<string,unknown>;failure?:{retryable:boolean;label?:string}};
const MAX_BYTES=12000; // Leaves space for Postgres JSONB text serialization.
const object=(x:unknown):x is Record<string,unknown>=>Boolean(x&&typeof x==='object'&&!Array.isArray(x));
const text=(x:unknown,max=500):string|undefined=>typeof x==='string'&&x.length<=max?x:undefined;
// The chat API starts its totalMs clock after access checks have finished.
function answerTiming(input:unknown){
 if(!object(input))return;
 const out:Record<string,number>={};
 for(const key of ['accessMs','totalMs','generationMs','qualityMs','evidenceChars']){
  const value=input[key];
  if(typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=1_000_000)out[key]=value;
 }
 if(out.accessMs!==undefined&&out.totalMs!==undefined)return out;
}
export function responseTimeMs(input:unknown){
 const timing=answerTiming(input);
 return timing?timing.accessMs+timing.totalMs:null;
}
/** Display identifiers from the server only. Drop pasted descriptions, private
 * metadata, duplicate refs and any malformed versions on both live and saved turns. */
export function sourceGuideVersions(value:unknown){
 const guides=new Map<string,{ref:string;version:number}>();
 if(Array.isArray(value))for(const item of value.slice(0,32)){
  if(!object(item)||typeof item.ref!=='string'||!/^(?:[A-Z]{2,8}-){1,2}\d{3,6}$/.test(item.ref)
    ||typeof item.version!=='number'||!Number.isSafeInteger(item.version)||item.version<1||guides.has(item.ref))continue;
  guides.set(item.ref,{ref:item.ref,version:item.version});
 }
 return [...guides.values()];
}
export function sanitizeResponseReceipt(raw:unknown):Record<string,unknown>|undefined{
 if(!object(raw))return;
 const out:Record<string,unknown>={};
 const framework=raw.writingFramework;
 const fallback=fallbackReceipt(raw.providerFallback);
 if(fallback)out.providerFallback=fallback;
 if(object(framework)&&typeof framework.ref==='string'&&/^[A-Z]{2,8}-\d{3,6}$/.test(framework.ref)&&
    typeof framework.version==='number'&&Number.isSafeInteger(framework.version)&&framework.version>0){
  out.writingFramework={ref:framework.ref,version:framework.version};
 }
 for(const key of ['model','requestedModel','repairModel','mode','engine','faithfulness','memoryScope','sourceBasis','evidenceMode','callSelectionMode']){const value=text(raw[key],1000);if(value!==undefined)out[key]=value;}
 if(text(raw.callSelectionToken,8192))out.callSelectionToken=raw.callSelectionToken;
 if(text(raw.payrollEdit,5000))out.payrollEdit=raw.payrollEdit;
 if(raw.payrollBasis==='previous_verified_report')out.payrollBasis=raw.payrollBasis;
 for(const key of ['words','evidenceDocuments','evidenceChunks','validCitations','invalidCitations','draftsCompared','targetWords','overlapPercent','savedScoringReportsRead'])if(typeof raw[key]==='number'&&Number.isFinite(raw[key])&&raw[key]>=0)out[key]=raw[key];
 for(const key of ['creative','revised'])if(typeof raw[key]==='boolean')out[key]=raw[key];
 for(const key of ['warnings','layers','unavailableReports','sourceClarifications'])if(Array.isArray(raw[key])){
  const values=raw[key] as unknown[];out[key]=values.slice(0,20).flatMap(value=>text(value,1000)===undefined?[]:[value]);
  if(values.length>20||values.some(value=>text(value,1000)===undefined))out.metadataOmitted=true;
 }
 if(object(raw.verificationUsage)&&text(raw.verificationUsage.model))out.verificationUsage={model:raw.verificationUsage.model};
 for(const field of ['sourceProjection','coverage'])if(object(raw[field])){
  const input=raw[field] as Record<string,unknown>,section:Record<string,unknown>={};
  for(const key of ['basis','profile','limitation']){const value=text(input[key],2000);if(value!==undefined)section[key]=value;else if(input[key]!==undefined)out.metadataOmitted=true;}
  for(const key of ['selectedCalls','reportsRead','analyzedCalls','snapshotCalls','originalSections','includedSections','omittedSections','originalChars','includedChars'])if(typeof input[key]==='number'&&Number.isFinite(input[key])&&input[key]>=0)section[key]=input[key];
  if(typeof input.complete==='boolean')section.complete=input.complete;
  if(Array.isArray(input.omittedHeadings))section.omittedHeadings=input.omittedHeadings.slice(0,16).flatMap(row=>object(row)&&text(row.heading,200)&&typeof row.sections==='number'&&Number.isFinite(row.sections)?[{heading:row.heading,sections:row.sections}]:[]);
  out[field]=section;
 }
 if(Array.isArray(raw.sourceReports)){
  out.sourceReports=raw.sourceReports.slice(0,16).flatMap(value=>{
   if(!object(value)||!text(value.report,200))return [];
   const row:Record<string,unknown>={report:value.report};
   for(const key of ['from','through','fetchedAt','dateBasis']){const v=text(value[key],500);if(v!==undefined)row[key]=v;}
   return [row];
  });
  if(raw.sourceReports.length>16)out.metadataOmitted=true;
 }
 // Preserve signed follow-up context first when a receipt is near the size limit.
 const timing=answerTiming(raw.timing);
 if(timing&&new TextEncoder().encode(JSON.stringify({...out,timing})).length<=MAX_BYTES-500)out.timing=timing;
 const sourceGuides=sourceGuideVersions(raw.sourceGuides);
 if(sourceGuides.length&&new TextEncoder().encode(JSON.stringify({...out,sourceGuides})).length<=MAX_BYTES-500)out.sourceGuides=sourceGuides;
 if(!Object.keys(out).length||new TextEncoder().encode(JSON.stringify(out)).length>MAX_BYTES-500)return;
 return out;
}
export function parseResponseMetadata(raw:unknown):ResponseMetadata|undefined{
 if(!object(raw)||raw.version!==1||typeof raw.capturedAt!=='string'||!Number.isFinite(Date.parse(raw.capturedAt))||typeof raw.answerSha256!=='string'||!/^[a-f0-9]{64}$/.test(raw.answerSha256))return;
 const receipt=sanitizeResponseReceipt(raw.receipt);
 const failure=object(raw.failure)&&typeof raw.failure.retryable==='boolean'?{retryable:raw.failure.retryable,...(text(raw.failure.label,200)?{label:String(raw.failure.label)}:{})}:undefined;
 if(!receipt&&!failure)return;
 const result:ResponseMetadata={version:1,capturedAt:raw.capturedAt,answerSha256:raw.answerSha256,...(text(raw.assistantMessageId,128)?{assistantMessageId:String(raw.assistantMessageId)}:{}),...(receipt?{receipt}:{}),...(failure?{failure}:{})};
 return new TextEncoder().encode(JSON.stringify(result)).length<=MAX_BYTES?result:undefined;
}
export async function validatedHistoricalMetadata(raw:unknown,answer:string):Promise<ResponseMetadata|undefined>{
 const value=parseResponseMetadata(raw);if(!value)return;
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(answer));
 const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
 return hash===value.answerSha256?value:undefined;
}
/** Opaque signed cohort reference; the Brain must validate intent, scope and
 * fresh source access. Never place this token in message text or display. */
export function latestCallSelectionToken(messages:readonly {role:string;responseMetadata?:unknown}[]):string|undefined{
 for(let i=messages.length-1;i>=0;i--){if(messages[i].role!=='assistant')continue;const token=parseResponseMetadata(messages[i].responseMetadata)?.receipt?.callSelectionToken;if(typeof token==='string')return token;}
}
