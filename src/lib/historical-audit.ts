/** Only an explicitly exhaustive call-corpus task opens the batch audit workflow.
 * Research used to create a writing deliverable stays in the normal writing flow. */
export function isHistoricalAudit(q:string):boolean {
 const creative = /\b(?:complete|ready.to.record|video|spoken|vsl)\s+(?:video\s+)?scripts?\b|\b(?:write|draft|create|develop|produce)\b[^.!?\n]{0,90}\b(?:scripts?|vsl|emails?|ad copy)\b/i.test(q);
 if(creative && !/\breports?\s+A\s*[–—-]\s*H\b/i.test(q))return false;
 const positive=q.replace(/\b(?:do not|don't|never)\s+(?:analy[sz]e|audit|classify|investigate)\b[^.!?\n]*/gi,'');
 return /\b(analy[sz]e|analysis|investigat\w*|audit|classif\w*)\b/i.test(positive)
 && /\b(calls?|transcripts?|sales history)\b/i.test(positive)
 && /\b(all (?:available (?:historical )?|historical )(?:sales data|sales calls?|calls?|transcripts?)|every (?:eligible |non-closed |available )?call|entire (?:available )?(?:database|sales history)|not (?:just |only )a sample|in batches)\b/i.test(positive);
}

/** A large creative/coaching brief needs saved research, not an A–H inventory. */
export function isCallResearchJob(q:string):boolean {
 if(isHistoricalAudit(q))return false;
 const positive=q.replace(/\b(?:do not|don't|never)\s+(?:analy[sz]e|audit|classify|investigate)\b[^.!?\n]*/gi,'');
 const count=/\b(?:last|latest|newest|most recent)\s+(\d+)\s+(?:(?:closed|not.closed|high.ticket|low.ticket|ht|lt|consultant|sales)\s+)*calls?\b/i.exec(positive);
 return /\b(calls?|transcripts?)\b/i.test(positive)&&/\b(write|create|draft|script|video|coach|analy[sz]e|analysis|build)\b/i.test(q)
  && (Number(count?.[1]??0)>10||/\b(?:all|every|entire|whole|hundreds? of|thousands? of)\s+(?:(?:available|historical|sales|eligible|consultant|company|our)\s+){0,4}(?:calls?|transcripts?|call (?:library|corpus|database))\b/i.test(positive));
}
