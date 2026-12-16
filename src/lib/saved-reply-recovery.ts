import {isoOrUndefined} from './message-times';
import type {ResponseMetadata} from './response-metadata';
export type RecoveryMessage={id:string;role:string;content:string;createdAt?:unknown;responseMetadata?:ResponseMetadata};
export type RecoveryTarget={chatId:string;conversationId:string;userId:string;userContent:string;userTime:string;epoch:number;attemptStartedAt:number};
export type SavedReplySnapshot={conversationId:string;messages:RecoveryMessage[]};
export type RecoveryCurrent={chatId:string;conversationId:string|null;epoch:number;blocked:boolean;messages:RecoveryMessage[]};
/** An HTTP200 stream can settle ready without any answer text. That is also
 * eligible for saved-turn reads; it is not proof of a model/provider failure. */
export function savedReplyRecoveryReason(status:string,error:unknown,emptyOutput:boolean):'error'|'empty'|null{
 return status==='error'&&error?'error':status==='ready'&&emptyOutput?'empty':null;
}
export function savedReplyAttemptKey(target:RecoveryTarget):string{
 return JSON.stringify([target.chatId,target.conversationId,target.userId,target.userTime,target.epoch,target.attemptStartedAt]);
}
export function recoveryTarget(chatId:string,conversationId:string|null,messages:RecoveryMessage[],epoch:number):RecoveryTarget|null{
 const user=[...messages].reverse().find(m=>m.role==='user'),time=isoOrUndefined(user?.createdAt);
 return conversationId&&user&&time?{chatId,conversationId,userId:user.id,userContent:user.content,userTime:time,epoch,attemptStartedAt:Date.now()}:null;
}
/** IDs in saved rows can change on persistence; match the immutable live user
 * identity locally, then the exact content/time pair in owned saved rows. */
export function recoveredReply<T extends RecoveryMessage>(target:RecoveryTarget,current:RecoveryCurrent,saved:SavedReplySnapshot):T[]|null{
 if(current.blocked||current.epoch!==target.epoch||current.chatId!==target.chatId||current.conversationId!==target.conversationId||saved.conversationId!==target.conversationId)return null;
 const messages=current.messages as T[];let index=messages.length-1;while(index>=0&&messages[index].role!=='user')index--;const user=messages[index];
 if(!user||user.id!==target.userId||user.content!==target.userContent||isoOrUndefined(user.createdAt)!==target.userTime)return null;
 if(messages.slice(index+1).some(m=>m.role!=='assistant')||messages.length>index+2)return null;
 const last=saved.messages.at(-1),previous=saved.messages.at(-2);
 if(!last||last.role!=='assistant'||!last.content.trim()||last.content.length>100000||previous?.role!=='user'||previous.content!==target.userContent)return null;
 const savedTime=isoOrUndefined(previous.createdAt),answerTime=isoOrUndefined(last.createdAt);
 if(!savedTime||Math.abs(Date.parse(savedTime)-Date.parse(target.userTime))>1||!answerTime||Date.parse(answerTime)<Date.parse(savedTime)||Date.parse(answerTime)<target.attemptStartedAt)return null;
 const partial=messages[index+1];
 if(partial?.content.trim()&&!last.content.startsWith(partial.content))return null;
 const answer={...(partial??{}),id:last.responseMetadata?.assistantMessageId??partial?.id??last.id,role:'assistant',content:last.content,createdAt:partial?.createdAt??new Date(answerTime),responseMetadata:last.responseMetadata} as T;
 return [...messages.slice(0,index+1),answer];
}
/** Five GETs at most, no model POST/reload. A change/Stop/abort invalidates every
 * in-flight response before applying it. Reads may wait for server-side saving. */
export async function recoverSavedReply(options:{target:RecoveryTarget;current:()=>RecoveryCurrent;apply:(messages:RecoveryMessage[])=>void;signal:AbortSignal;fetcher?:typeof fetch;delays?:number[]}):Promise<boolean>{
 const {target,current,apply,signal}=options,fetcher=options.fetcher??fetch;
 let originalMessages:string|undefined;
 for(const delay of options.delays??[250,1500,3000,7000,15000]){
  if(signal.aborted)return false;
  if(delay)await new Promise<void>(resolve=>{const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',finish);resolve();};const timer=setTimeout(finish,delay);signal.addEventListener('abort',finish,{once:true});});
  const now=current(),active=recoveryTarget(now.chatId,now.conversationId,now.messages,now.epoch);if(!active||active.userId!==target.userId||active.userContent!==target.userContent||active.userTime!==target.userTime)return false;
  if(signal.aborted||now.blocked||now.epoch!==target.epoch||now.chatId!==target.chatId||now.conversationId!==target.conversationId)return false;
  const signature=JSON.stringify(now.messages);if(originalMessages!==undefined&&signature!==originalMessages)return false;originalMessages??=signature;
  try{
   const response=await fetcher('/api/conversations/'+encodeURIComponent(target.conversationId)+'/saved-reply',{method:'GET',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(7000)])});
   if([401,403,404].includes(response.status))return false;
   if(!response.ok)continue;
   const snapshot=await response.json() as SavedReplySnapshot;
   if(signal.aborted||!snapshot||!Array.isArray(snapshot.messages))continue;
   const latest=current();if(JSON.stringify(latest.messages)!==originalMessages)return false;
   const next=recoveredReply(target,latest,snapshot);
   if(next&&!signal.aborted){apply(next);return true;}
  }catch{if(signal.aborted)return false;}
 }
 return false;
}
