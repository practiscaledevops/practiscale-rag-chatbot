import {formatDataStreamPart} from 'ai';
/** Give manual text streams the same standard AI SDK start-step identity as
 * native model streams. Native steps/continuations pass through unchanged. */
export function withAssistantStreamIdentity(stream:ReadableStream<Uint8Array>,createId=()=>crypto.randomUUID()):ReadableStream<Uint8Array>{
 const decoder=new TextDecoder(),encoder=new TextEncoder();let pending='',started=false;
 function line(value:string,controller:TransformStreamDefaultController<Uint8Array>){
  if(value.startsWith('f:'))started=true;
  if(value.startsWith('0:')&&!started){controller.enqueue(encoder.encode(formatDataStreamPart('start_step',{messageId:createId()})));started=true;}
  controller.enqueue(encoder.encode(value+'\n'));
 }
 return stream.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
  transform(chunk,controller){pending+=decoder.decode(chunk,{stream:true});let index;while((index=pending.indexOf('\n'))>=0){line(pending.slice(0,index),controller);pending=pending.slice(index+1);}},
  flush(controller){pending+=decoder.decode();if(pending)line(pending,controller);},
 }));
}
