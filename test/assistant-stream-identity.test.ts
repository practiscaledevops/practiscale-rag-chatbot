import {it,expect} from 'vitest';
import {processDataStream} from '@ai-sdk/ui-utils';
import {withAssistantStreamIdentity} from '@/lib/assistant-stream-identity';
function bytes(chunks:Uint8Array[]){return new ReadableStream<Uint8Array>({start(c){for(const chunk of chunks)c.enqueue(chunk);c.close();}});}
const enc=new TextEncoder();
it('injects exactly one SDK start_step before manual text, including split frames and UTF8',async()=>{
 const input='2:[{"type":"status","message":"Reading"}]\n0:"اردو café"\n0:" continuation"\nd:{"finishReason":"stop"}\n';
 const data=enc.encode(input),chunks=Array.from(data,byte=>new Uint8Array([byte]));
 const output=await new Response(withAssistantStreamIdentity(bytes(chunks),()=> 'logical-turn-1')).text();
 expect(output.match(/^f:/gm)).toHaveLength(1);expect(output.indexOf('f:')).toBeLessThan(output.indexOf('0:'));
 const ids:string[]=[],text:string[]=[];
 await processDataStream({stream:bytes([enc.encode(output)]),onStartStepPart:value=>{ids.push(value.messageId);},onTextPart:value=>{text.push(value);}});
 expect(ids).toEqual(['logical-turn-1']);expect(text.join('')).toBe('اردو café continuation');
});
it('preserves native and continuation step identities without injecting another ID',async()=>{
 const input='f:{"messageId":"native"}\n0:"First"\ne:{"finishReason":"tool-calls","isContinued":true}\nf:{"messageId":"native"}\n0:" continued"\nd:{"finishReason":"stop"}\n';
 expect(await new Response(withAssistantStreamIdentity(bytes([enc.encode(input)]),()=>{throw Error('must not allocate');})).text()).toBe(input);
});
it('allocates different logical IDs for concurrent identical answers and leaves nontext error streams alone',async()=>{
 const manual='0:"Identical"\nd:{"finishReason":"stop"}\n';
 const results=await Promise.all(['attempt-1','attempt-2'].map(id=>new Response(withAssistantStreamIdentity(bytes([enc.encode(manual)]),()=>id)).text()));
 expect(results[0]).toContain('attempt-1');expect(results[1]).toContain('attempt-2');
 const error='3:"Unavailable"\n';expect(await new Response(withAssistantStreamIdentity(bytes([enc.encode(error)]),()=>{throw Error('no answer');})).text()).toBe(error);
});
