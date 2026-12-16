/** Presentation only. Persisted messages retain this reference for authorized
 * follow-up retrieval and duplicate-result detection. */
export function visibleAnswerText(content: string): string {
  return content.replace(/(?:^|\n)[ \t]*\[(?:Completed research job|Research result attachment|Saved research answer): [a-f0-9-]{36}\][ \t]*(?=\n|$)/gi,'').trimEnd();
}

export function answerWordCount(value: unknown, content?: string): number | undefined {
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&(value!==0||content===undefined||!visibleAnswerText(content).trim()))return Math.floor(value);
  if(content===undefined)return undefined;
  const visible=visibleAnswerText(content).trim();
  return visible?visible.split(/\s+/u).length:0;
}

export function selectedCallsLabel(count: number): string {
  return count.toLocaleString()+' authorized '+(count===1?'call':'calls')+' selected';
}
