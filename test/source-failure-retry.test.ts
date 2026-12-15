import {it,expect} from 'vitest';
import {sourceFailureRetry} from '@/lib/source-failure-retry';
const failed='The company report could not be completed. Your question is still here. Retry the report or ask for a narrower period. No partial or zero total has been substituted.';
const assistant=(content:string)=>[{role:'user',content:'How many setters?'},{role:'assistant',content}];
it('retains an explicit Retry report affordance after reloading the persisted source failure without stream data',()=>{
 const saved=JSON.parse(JSON.stringify(assistant(failed)));
 expect(sourceFailureRetry(saved)).toMatchObject({label:'Retry report'});
 expect(sourceFailureRetry(saved,[{type:'report_error',retryable:true,label:'Company report unavailable'}])).toEqual(sourceFailureRetry(saved));
});
it('distinguishes temporarily unavailable verification from unsupported answers needing clarification',()=>{
 expect(sourceFailureRetry(assistant("The evidence verification step is temporarily unavailable, so I couldn't confirm this answer. Please retry. This does not mean the requested information is absent from your records."))).toMatchObject({label:'Retry answer'});
 expect(sourceFailureRetry(assistant("I couldn't verify the generated answer against the available company records, so I have withheld it. Please narrow the question to a specific call, client, period or document so I can check the evidence again."))).toBeNull();
 expect(sourceFailureRetry(assistant('Whose Payroll earnings would you like, and for which month? I have not substituted company totals.'),[{type:'report_error',retryable:true,label:'Report scope needs clarification'}])).toBeNull();
});
it('does not infer failures from ordinary business limitations, quoted failure text, older answers or the next user turn',()=>{
 for(const text of ['116 setters.', 'Revenue is unavailable in the supplied records. Which period do you mean?', 'Example error: '+failed, '"'+failed+'"'])expect(sourceFailureRetry(assistant(text))).toBeNull();
 expect(sourceFailureRetry([...assistant(failed),{role:'assistant',content:'116 setters.'}])).toBeNull();
 expect(sourceFailureRetry([...assistant(failed),{role:'user',content:'Show Kate instead'}],[{type:'report_error',retryable:true}])).toBeNull();
});
it('recognizes known lookup/source failures with harmless whitespace or an internal saved-reference marker, without receipts',()=>{
 const text='The saved call-text lookup could not be completed. No niche list or zero count was substituted. Retry this call lookup; no Payroll or GHL report is needed.';
 const notice=sourceFailureRetry(assistant(text.replace(/\. /g,'.\n\n')+'\n[Completed research job: 11111111-1111-4111-8111-111111111111]'));
 expect(notice).toMatchObject({label:'Retry lookup'});expect(notice).not.toHaveProperty('receipt');expect(notice).not.toHaveProperty('model');
});
