import {it,expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {latestAnswerStatus} from '@/lib/answer-status';
import {StreamingSeriesProgress} from '@/components/AnswerProgress';
it('updates series progress from generating events and clears it on a later ordinary status',()=>{
 const events=[{type:'status',stage:'generating',seriesProgress:true,label:'Writing script 2 of 10'},{type:'heartbeat'}];
 expect(latestAnswerStatus(events)).toEqual({label:'Writing script 2 of 10',seriesProgress:true});
 expect(latestAnswerStatus([...events,{type:'status',stage:'generating',seriesProgress:true,label:'Checking script 2 of 10'}]).label).toBe('Checking script 2 of 10');
 expect(latestAnswerStatus([...events,{type:'status',label:'Preparing answer'}])).toEqual({label:'Preparing answer',seriesProgress:false});
 expect(latestAnswerStatus([{type:'status',label:'Unknown flag',seriesProgress:'true'}]).seriesProgress).toBe(false);
});
it('shows a concise line after text starts but never duplicates initial progress or survives Stop/finish',()=>{
 const props={busy:true,hasAnswerText:true,label:'Writing script 3 of 10',seriesProgress:true};
 const render=(patch={})=>renderToStaticMarkup(createElement(StreamingSeriesProgress,{...props,...patch}));
 expect(render()).toContain('Script series progress');expect(render()).toContain('Writing script 3 of 10');
 expect(render({busy:false})).toBe('');expect(render({hasAnswerText:false})).toBe('');expect(render({seriesProgress:false})).toBe('');expect(render({label:null})).toBe('');
});
