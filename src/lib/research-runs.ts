import {visibleAnswerText} from './answer-display';
import {researchResultMessage} from './saved-research-answer';

export interface ResearchRun {
  id: string;
  title: string;
  startedAt: number;
  userId: string;
  conversationId: string;
  originTurnId?: string;
  originText?: string;
  originUserIndex?: number;
  requestId?: string;
  query?: string;
  preparing?: boolean;
  hidden?: boolean;
  history?: {role:'user'|'assistant'|'system';content:string;createdAt?:string}[];
}

export function researchOriginMatches(run: ResearchRun, message: {id:string;content:string}, userIndex: number): boolean {
  return run.originTurnId === message.id || (run.originUserIndex === userIndex && run.originText === message.content);
}

export function hasResearchResult(messages: readonly {content:string}[], jobId: string): boolean {
  return messages.some(message=>message.content.includes('[Completed research job: '+jobId+']'));
}

/** A result attachment is distinct from later follow-ups carrying the same
 * context reference. Never replace a follow-up merely because its marker matches. */
export function upsertResearchResult<T extends {id:string;role:string;content:string}>(messages:T[],run:ResearchRun,answer:string,userId:string,conversationId:string,create:()=>T):T[]{
  if(run.userId!==userId||run.conversationId!==conversationId||run.hidden)return messages;
  const marker='[Completed research job: '+run.id+']',attachment='[Research result attachment: '+run.id+']';
  let target=messages.findIndex(m=>m.role==='assistant'&&m.content.includes(attachment));
  // Legacy messages lack the attachment marker. Migrate only an unambiguous
  // original-turn answer before another user turn; never scan later follow-ups.
  if(target<0){
    let userIndex=-1;
    const origin=messages.findIndex(m=>{if(m.role!=='user')return false;userIndex++;return researchOriginMatches(run,m,userIndex);});
    if(origin>=0)for(let i=origin+1;i<messages.length&&messages[i].role!=='user';i++)if(messages[i].role==='assistant'&&messages[i].content.includes(marker)){target=i;break;}
  }
  const visible=visibleAnswerText(answer).trimEnd();
  if(target<0&&messages.some(m=>m.role==='assistant'&&m.content.includes(marker)&&visibleAnswerText(m.content)===visible))return messages;
  const content=researchResultMessage(answer,run.id);
  if(target>=0){if(messages[target].content===content)return messages;return messages.map((m,i)=>i===target?{...m,content}:m);}
  return [...messages,{...create(),role:'assistant',content}];
}

export async function readAuthorizedSavedAnalyses(ids: readonly string[], fetcher: typeof fetch = fetch,signal?:AbortSignal): Promise<Array<{id:string;title:string}>> {
  const unique=[...new Set(ids)].filter(id=>/^[a-f0-9-]{36}$/i.test(id)).slice(0,20);
  const rows=await Promise.all(unique.map(async id=>{
    try{
      const response=await fetcher('/api/jobs/'+encodeURIComponent(id),{cache:'no-store',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15_000)]):AbortSignal.timeout(15_000)});
      if(!response.ok)return null;
      const data=await response.json();
      return data.job?.id===id&&typeof data.job.title==='string'?{id,title:data.job.title}:null;
    }catch{return null;}
  }));
  return rows.filter((row):row is {id:string;title:string}=>row!==null);
}

export function researchStorageKey(userId: string, conversationId: string): string {
  return `practiscale:research:v2:${userId}:${conversationId}`;
}

/** Unowned legacy global entries are never assigned to a chat by inference. */
export function readResearchRuns(raw: string | null, userId: string, conversationId: string, now = Date.now()): ResearchRun[] {
  if (!userId || !conversationId) return [];
  try {
    const rows: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(rows) ? rows.filter((row): row is ResearchRun => Boolean(row && typeof row === 'object' &&
      typeof row.id === 'string' && typeof row.title === 'string' && row.userId === userId &&
      row.conversationId === conversationId && typeof row.startedAt === 'number' &&
      now - row.startedAt < 30 * 24 * 60 * 60 * 1000)) : [];
  } catch { return []; }
}

/** Panels and live status share the same owner/chat gate, including scope transitions. */
export function visibleResearchRuns(runs:readonly ResearchRun[],userId:string,conversationId:string):ResearchRun[]{
  return runs.filter(run=>!run.hidden&&run.userId===userId&&run.conversationId===conversationId);
}

/** Bound storage by the newest scoped runs so a new active job survives reload. */
export function researchRunsForStorage(runs:readonly ResearchRun[],userId:string,conversationId:string,limit=20):ResearchRun[]{
 if(!userId||!conversationId)return [];
 const unique=new Map<string,ResearchRun>();for(const run of runs)if(run.userId===userId&&run.conversationId===conversationId){unique.delete(run.id);unique.set(run.id,run);}
 const bounded=Math.max(0,Math.floor(limit));return bounded?[...unique.values()].slice(-bounded):[];
}
