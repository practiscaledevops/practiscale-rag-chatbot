/** Only the latest labeled status can opt into an in-answer progress line.
 * Heartbeats/source events do not replace it; a later ordinary status does. */
export function latestAnswerStatus(events:readonly unknown[]):{label:string|null;seriesProgress:boolean}{
 let label:string|null=null,seriesProgress=false;
 for(const event of events){if(!event||typeof event!=='object'||Array.isArray(event))continue;const row=event as Record<string,unknown>;
  if(row.type==='status'&&typeof row.label==='string'){label=row.label;seriesProgress=row.seriesProgress===true;}
 }
 return {label,seriesProgress};
}
