import {fallbackReceipt} from './fallback-receipt';
import {sourceGuideVersions} from './response-metadata';

/** Presentation of explicit receipt fields only, never an access/verification
 * decision or a count inferred from retrieved documents/chunks. */
const row=(value:unknown):Record<string,unknown>|null=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
const count=(value:unknown):number|null=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null;
const labels:Record<string,string>={performance:'sales performance',payroll:'calculated payroll',attendance:'attendance',people:'people',teams:'teams',activity:'activity',setter_activity:'setter activity'};
function reportLabel(value:string):string{
 return labels[value]??(/^[a-z][a-z _-]{0,60}$/i.test(value)?value:'other report');
}
function reportList(values:string[]):string{
 const names=[...new Set(values.map(reportLabel))];return names.slice(0,3).join(', ')+(names.length>3?` +${names.length-3} more`:'');
}
export function receiptSourceSummary(receipt:Record<string,unknown>,historical=false):string|null{
 const parts:string[]=[],coverage=row(receipt.coverage),projection=row(receipt.sourceProjection);
 const basis=receipt.sourceBasis??coverage?.basis;
 const framework=row(receipt.writingFramework);
 const recovery=fallbackReceipt(receipt.providerFallback);
 if(recovery)parts.push('Credit fallback · '+(['writer','reviewer','helper'] as const)
  .filter(role=>recovery[role]).map(role=>role+' '+recovery[role]).join(', '));
 if(typeof framework?.ref==='string'&&/^[A-Z]{2,8}-\d{3,6}$/.test(framework.ref)&&(count(framework.version)??0)>0){
  parts.push('writing framework '+framework.ref+' v'+String(framework.version));
 }
 const guides=sourceGuideVersions(receipt.sourceGuides).filter(g=>g.ref!==framework?.ref);
 if(guides.length){
  const shown=guides.slice(0,3).map(g=>g.ref+' v'+g.version).join(', ');
  parts.push('reference material '+shown+(guides.length>3?' +'+(guides.length-3)+' more':''));
 }
 if(basis==='saved_scoring_reports'){
  const read=count(receipt.savedScoringReportsRead)??count(coverage?.reportsRead),selected=count(coverage?.selectedCalls);
  parts.push(read===null?'saved Scoring reports':`${read}${selected!==null&&read<=selected?`/${selected}`:''} saved Scoring ${read===1&&selected===null?'report':'reports'} read`);
 }else if(basis==='transcript_audit')parts.push('call transcript evidence');
 const reports=Array.isArray(receipt.sourceReports)?receipt.sourceReports.flatMap(value=>{const item=row(value);return typeof item?.report==='string'&&item.report.trim()?[item.report]:[];}):[];
 if(reports.length)parts.push('Sales Payroll: '+reportList(reports));
 if(receipt.callSelectionMode==='same_membership_current_facts')parts.push(historical?'same calls, data checked for that answer':'same calls, data rechecked');
 else if(receipt.callSelectionMode==='fresh_latest')parts.push(historical?'fresh selection for that answer':'fresh latest selection');
 if(coverage?.complete===false)parts.push('partial source coverage');
 if((count(projection?.omittedSections)??0)>0)parts.push('some report sections omitted');
 const unavailable=Array.isArray(receipt.unavailableReports)?receipt.unavailableReports.filter((value):value is string=>typeof value==='string'&&value.trim().length>0):[];
 if(unavailable.length)parts.push('unavailable: '+reportList(unavailable));
 return parts.length?(historical?'Saved sources: ':'Sources: ')+parts.join(' · '):null;
}
