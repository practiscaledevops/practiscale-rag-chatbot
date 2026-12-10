import {expect,it} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {visibleAnswerText,answerWordCount,selectedCallsLabel} from '@/lib/answer-display';
import {GenerationReceipt} from '@/app/(app)/_components/CreativeStudio';

it('hides only the internal result reference in presentation while preserving the raw follow-up payload',()=>{
 const raw='A verified coaching answer.\n\n[Completed research job: f094ab12-1111-4111-8111-111111111111]';
 expect(visibleAnswerText(raw)).toBe('A verified coaching answer.');
 expect(raw).toContain('[Completed research job: f094ab12-1111-4111-8111-111111111111]');
 expect(answerWordCount(undefined,raw)).toBe(4);
 expect(visibleAnswerText('Explain [Completed research job: unknown]')).toBe('Explain [Completed research job: unknown]');
});

it('derives a missing receipt count from displayed text without overwriting a supplied count',()=>{
 const html=renderToStaticMarkup(createElement(GenerationReceipt,{receipt:{mode:'business report',model:'none'},answerText:'Three verified words'}));
 expect(html).toContain('3 words');expect(html).not.toContain('0 words');
 expect(answerWordCount(12,'Three verified words')).toBe(12);
 expect(answerWordCount(undefined)).toBeUndefined();
});

it('uses singular selection copy for one call and plural for larger selections',()=>{
 expect(selectedCallsLabel(1)).toBe('1 authorized call selected');
 expect(selectedCallsLabel(11)).toBe('11 authorized calls selected');
});

it('hides result attachment provenance as well as its follow-up reference without removing visible qualifications',()=>{
 const id='11111111-1111-4111-8111-111111111111';const text='Public answer. Source qualification remains.\n\n[Research result attachment: '+id+']\n[Completed research job: '+id+']';
 expect(visibleAnswerText(text)).toBe('Public answer. Source qualification remains.');
});
