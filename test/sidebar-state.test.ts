import {expect,it} from 'vitest';
import {readSidebarPreference,sidebarPreferenceKey,sidebarVisible} from '@/lib/sidebar-state';

it('keeps hidden desktop and off-canvas mobile controls noninteractive, including breakpoint changes',()=>{
  expect(sidebarVisible(true,true,true)).toBe(false);
  expect(sidebarVisible(true,false,false)).toBe(true);
  expect(sidebarVisible(false,false,false)).toBe(false);
  expect(sidebarVisible(false,true,true)).toBe(true);
});
it('isolates navigation and agents preferences by signed-in owner',()=>{
  expect(sidebarPreferenceKey('alice','agents')).not.toBe(sidebarPreferenceKey('bob','agents'));
  expect(sidebarPreferenceKey('alice','agents')).not.toBe(sidebarPreferenceKey('alice','navigation'));
  expect(sidebarPreferenceKey('','agents')).toBeNull();
  const values=new Map([[sidebarPreferenceKey('alice','agents')!,'0']]);
  const storage={getItem:(key:string)=>values.get(key)??null};
  expect(readSidebarPreference(storage,sidebarPreferenceKey('alice','agents'),true)).toBe(false);
  expect(readSidebarPreference(storage,sidebarPreferenceKey('bob','agents'),true)).toBe(true);
});
it('retains usable defaults when saved preferences are absent, malformed or blocked',()=>{
  expect(readSidebarPreference({getItem:()=>{throw Error('blocked');}},'key',true)).toBe(true);
  expect(readSidebarPreference({getItem:()=>'{bad data'},'key',false)).toBe(false);
  expect(readSidebarPreference({getItem:()=>null},'key',false)).toBe(false);
});
