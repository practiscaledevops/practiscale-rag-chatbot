"use client";

import {useEffect, useState, useSyncExternalStore} from 'react';

const desktopQuery='(min-width: 1024px)';
const subscribe=(notify:()=>void)=>{const media=window.matchMedia(desktopQuery);media.addEventListener('change',notify);return()=>media.removeEventListener('change',notify);};
const desktopSnapshot=()=>window.matchMedia(desktopQuery).matches;
const serverSnapshot=()=>true;
export function useDesktopSidebar(){return useSyncExternalStore(subscribe,desktopSnapshot,serverSnapshot);}
export function sidebarVisible(desktop:boolean,collapsed:boolean,mobileOpen:boolean){return desktop?!collapsed:mobileOpen;}
export function sidebarPreferenceKey(owner:string,kind:'navigation'|'agents'){return owner?`practiscale:sidebar:v1:${owner}:${kind}`:null;}
export function readSidebarPreference(storage:Pick<Storage,'getItem'>,key:string|null,fallback:boolean){
  if(!key)return fallback;
  try{const value=storage.getItem(key);return value==='1'?true:value==='0'?false:fallback;}catch{return fallback;}
}
/** Hydrate before writing so a reload cannot overwrite a saved collapsed state. */
export function useSidebarPreference(key:string|null,fallback:boolean){
  const [value,setValue]=useState(fallback),[loadedKey,setLoadedKey]=useState<string|null>(null);
  useEffect(()=>{let saved=fallback;try{saved=readSidebarPreference(window.localStorage,key,fallback);}catch{/* Storage may be unavailable. */}setValue(saved);setLoadedKey(key);},[key,fallback]);
  useEffect(()=>{if(!key||loadedKey!==key)return;try{window.localStorage.setItem(key,value?'1':'0');}catch{/* UI controls still work without storage. */}},[key,loadedKey,value]);
  return [value,setValue] as const;
}
