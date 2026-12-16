/** Only the latest labeled status can opt into an in-answer progress line.
 * Heartbeats/source events do not replace it; a later ordinary status does. */
export function latestAnswerStatus(events:readonly unknown[]):{label:string|null;seriesProgress:boolean}{
 let label:string|null=null,seriesProgress=false;
 for(const event of events){if(!event||typeof event!=='object'||Array.isArray(event))continue;const row=event as Record<string,unknown>;
  if(row.type==='status'&&typeof row.label==='string'){label=row.label;seriesProgress=row.seriesProgress===true;}
 }
 return {label,seriesProgress};
}

export type VerifiedScript = {number:number;total:number;text:string};

/** Live events are a transient view. Only the ordered text stream is
 * persisted and used for follow-ups. Never infer readiness from a draft. */
export function liveVerifiedScripts(events:readonly unknown[]):VerifiedScript[]{
  const byNumber=new Map<number,VerifiedScript>();
  let count:number|undefined;
  for(const event of events){
    if(!event || typeof event!=='object' || Array.isArray(event))continue;
    const row=event as Record<string,unknown>;
    if(row.type!=='verified_script')continue;
    const {number,total,text}=row;
    if(typeof number!=='number'||typeof total!=='number'||!Number.isSafeInteger(number)||
       !Number.isSafeInteger(total)||number<1||number>total||byNumber.has(number))continue;
    if(count!==undefined&&total!==count)continue;
    if(typeof text!=='string'||!text.startsWith('## Script '+number+' — ')||
       !/\n\s*\S/.test(text)||/^## Script \d+ — /m.test(text.slice(text.indexOf('\n'))))continue;
    count=total;
    byNumber.set(number,{number,total,text});
  }
  return [...byNumber.values()];
}
