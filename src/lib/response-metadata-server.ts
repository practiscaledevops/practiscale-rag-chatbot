import {createHash} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import {parseResponseMetadata,sanitizeResponseReceipt,type ResponseMetadata} from './response-metadata';
export const answerDigest=(answer:string)=>createHash('sha256').update(answer).digest('hex');
export function metadataForAnswer(raw:unknown,answer:string):ResponseMetadata|undefined{
 const value=parseResponseMetadata(raw);return value?.answerSha256===answerDigest(answer)?value:undefined;
}
export function metadataFromEvents(events:unknown[],answer:string,capturedAt=new Date().toISOString(),assistantMessageId?:string):ResponseMetadata|undefined{
 let receipt:Record<string,unknown>|undefined,failure:ResponseMetadata['failure'];
 for(const event of events){
  if(!event||typeof event!=='object'||Array.isArray(event))continue;
  const row=event as Record<string,unknown>;
  if(row.type==='generation_receipt')receipt=sanitizeResponseReceipt(row);
  if(row.type==='report_error'&&typeof row.retryable==='boolean')failure={retryable:row.retryable,...(typeof row.label==='string'&&row.label.length<=200?{label:row.label}:{})};
 }
 return parseResponseMetadata({version:1,capturedAt,answerSha256:answerDigest(answer),assistantMessageId,receipt,failure});
}
export function missingResponseMetadata(error:{code?:string;message?:string}|null|undefined):boolean{
 return Boolean(error&&['42703','PGRST204'].includes(error.code??'')&&/response_metadata/.test(error.message??''));
}
/** Session-bound caller only; no service-role client or permission cache. */
export async function readMessagesWithMetadata(db:SupabaseClient,conversationId:string,options:{tail?:number;signal?:AbortSignal}={}){
 const read=(metadata:boolean)=>{
  let q=db.from('messages').select('id,role,content,created_at'+(metadata?',response_metadata':'')).eq('conversation_id',conversationId).order('created_at',{ascending:!options.tail});
  if(options.tail)q=q.limit(options.tail);if(options.signal)q=q.abortSignal(options.signal);return q;
 };
 let result=await read(true);if(missingResponseMetadata(result.error))result=await read(false);
 return {data:result.data as unknown as {id:string;role:string;content:string|null;created_at:string;response_metadata?:unknown}[]|null,error:result.error};
}
