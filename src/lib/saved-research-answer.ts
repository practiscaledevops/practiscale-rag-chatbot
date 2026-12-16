import {visibleAnswerText} from './answer-display';
export const INLINE_RESEARCH_ANSWER_CHARS=40_000;
export const SAVED_ANSWER_PREVIEW_CHARS=2_000_000;
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const ref=new RegExp('(?:^|\\n)\\[Saved research answer: ('+uuid+')\\](?=\\n|$)','i');
/** A pointer is display data, never authority. The job endpoint reauthorizes. */
export function savedResearchAnswerId(content:string):string|null{
 const id=content.match(ref)?.[1]?.toLowerCase();
 return id&&content.toLowerCase().includes('[research result attachment: '+id+']')&&content.toLowerCase().includes('[completed research job: '+id+']')?id:null;
}
export function researchResultMessage(answer:string,id:string):string{
 const text=visibleAnswerText(answer).trimEnd();
 const attachment='[Research result attachment: '+id+']',reference='[Completed research job: '+id+']';
 return (text.length>INLINE_RESEARCH_ANSWER_CHARS?'The saved result is available below. You can read or download the full answer and ask follow-ups in this chat.\n\n[Saved research answer: '+id+']':text)+'\n\n'+attachment+'\n'+reference;
}
/** Only original result attachments can be reference-backed. A later rewrite
 * with the same context marker is its own answer and must remain unchanged. */
export function compactOriginalResearchAnswer(content:string):string{
 if(content.length<=INLINE_RESEARCH_ANSWER_CHARS||savedResearchAnswerId(content))return content;
 const id=content.match(new RegExp('(?:^|\\n)\\[Research result attachment: ('+uuid+')\\](?=\\n|$)','i'))?.[1];
 return id&&content.includes('[Completed research job: '+id+']')?researchResultMessage(content,id):content;
}
export async function readSavedResearchAnswer(id:string,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<{answer:string;partial:boolean}>{
 signal.throwIfAborted();
 const response=await fetcher('/api/jobs/'+encodeURIComponent(id),{method:'GET',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(30_000)])});
 if(!response.ok)throw Error(response.status===401||response.status===403?'Saved result access is unavailable for this account.':'The saved result could not be loaded.');
 const data=await response.json();
 signal.throwIfAborted();
 if(typeof data?.job?.id!=='string'||data.job.id.toLowerCase()!==id.toLowerCase()||!['completed','partial'].includes(data.job.status)||typeof data.job.result?.deliverable!=='string'||!data.job.result.deliverable.trim())throw Error('A finished saved answer is not available.');
 if(data.job.result.deliverable.length>SAVED_ANSWER_PREVIEW_CHARS)throw Error('This result is too large for the interactive reader. Download the full saved result instead.');
 return {answer:visibleAnswerText(data.job.result.deliverable),partial:data.job.status==='partial'};
}
/** Explicit export only. Resolve each job once with CURRENT authorization;
 * never replace the live/stored transcript with its large export payload. */
export async function hydrateResearchExports<T extends {role:string;content:string}>(messages:T[],signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<T[]>{
 const ids=[...new Set(messages.flatMap(message=>{const id=message.role==='assistant'?savedResearchAnswerId(message.content):null;return id?[id]:[];}))];
 if(!ids.length)return messages;
 if(ids.length>20)throw Error('Download saved answers individually when exporting more than 20 large results.');
 const answers=new Map<string,string>();let chars=0;
 for(let offset=0;offset<ids.length;offset+=4){
  const read=await Promise.all(ids.slice(offset,offset+4).map(async id=>({id,...await readSavedResearchAnswer(id,signal,fetcher)})));
  for(const result of read){chars+=result.answer.length;if(chars>4_000_000)throw Error('This export is too large. Download the saved answers individually.');answers.set(result.id,result.answer);}
 }
 signal.throwIfAborted();
 return messages.map(message=>{const id=message.role==='assistant'?savedResearchAnswerId(message.content):null;return id?{...message,content:answers.get(id)!}:message;});
}
/** Whole sections/paragraphs only. Joining the parts reproduces every byte;
 * fences are never split on a heading-looking line inside code. */
export function savedAnswerSections(answer:string):{title:string;content:string}[]{
 const lines=answer.split(/(?<=\n)/),headings:{offset:number;level:number;title:string}[]=[],paragraphs:number[]=[];
 let offset=0,fence:string|null=null;
 for(const line of lines){
  const mark=line.match(/^ {0,3}(`{3,}|~{3,})/);
  if(mark){if(!fence)fence=mark[1];else if(mark[1][0]===fence[0]&&mark[1].length>=fence.length&&/^ {0,3}(?:`{3,}|~{3,})[ \t]*\r?\n?$/.test(line))fence=null;}
  else if(!fence){
   const heading=line.match(/^(#{1,3})[ \t]+(.+?)[ \t]*\r?\n?$/);if(heading)headings.push({offset,level:heading[1].length,title:heading[2]});
   if(!line.trim())paragraphs.push(offset+line.length);
  }
  offset+=line.length;
 }
 const level=[1,2,3].find(value=>headings.filter(h=>h.level===value).length>1);
 let starts=level?headings.filter(h=>h.level<=level).map(h=>h.offset):[];
 if(!starts.length){starts=[0];for(const boundary of paragraphs)if(boundary-starts.at(-1)!>=24_000&&boundary<answer.length)starts.push(boundary);}
 if(starts[0]!==0)starts.unshift(0);starts=[...new Set(starts)].filter(start=>start<answer.length);
 const group=Math.max(1,Math.ceil(starts.length/64));starts=starts.filter((_,index)=>index%group===0);
 return starts.map((start,index)=>({title:headings.find(h=>h.offset===start)?.title.slice(0,100)||'Part '+(index+1),content:answer.slice(start,starts[index+1]??answer.length)}));
}
