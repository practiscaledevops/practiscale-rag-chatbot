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

export async function readAuthorizedSavedAnalyses(ids: readonly string[], fetcher: typeof fetch = fetch): Promise<Array<{id:string;title:string}>> {
  const unique=[...new Set(ids)].filter(id=>/^[a-f0-9-]{36}$/i.test(id)).slice(0,20);
  const rows=await Promise.all(unique.map(async id=>{
    try{
      const response=await fetcher('/api/jobs/'+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(15_000)});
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
