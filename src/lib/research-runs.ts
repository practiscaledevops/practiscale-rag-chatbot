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
}

export function researchOriginMatches(run: ResearchRun, message: {id:string;content:string}, userIndex: number): boolean {
  return run.originTurnId === message.id || (run.originUserIndex === userIndex && run.originText === message.content);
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
