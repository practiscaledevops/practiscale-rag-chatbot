import {it,expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {latestAnswerStatus,liveVerifiedScripts} from '@/lib/answer-status';
import {StreamingSeriesProgress} from '@/components/AnswerProgress';
it('keeps verified scripts in arrival order without duplicating, renumbering or carrying over previous turns',()=>{
 const item=(number:number)=>({type:'verified_script',number,total:3,text:'## Script '+number+' — Title\n\nSpoken copy'});
 const stream=[item(3),{type:'heartbeat'},item(2),{...item(3),text:item(3).text+' changed'},item(1)];
 expect(liveVerifiedScripts(stream).map(s=>s.text)).toEqual([item(3).text,item(2).text,item(1).text]);
 expect(liveVerifiedScripts([])).toEqual([]);
});
it('rejects draft, malformed, concatenated and mismatched events',()=>{
 const row={type:'verified_script',number:2,total:3,text:'## Script 2 — Second\n\nCopy'};
 expect(liveVerifiedScripts([null,undefined,{...row,type:'draft'}, {...row,text:'## Script 2 — Second'},
  {...row,number:1},{...row,number:2.5},{...row,total:1},{...row,text:row.text+'\n## Script 3 — Third\nCopy'}])).toEqual([]);
 expect(liveVerifiedScripts([row,{...row,total:4,number:1,text:'## Script 1 — First\nCopy'}])).toHaveLength(1);
});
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
