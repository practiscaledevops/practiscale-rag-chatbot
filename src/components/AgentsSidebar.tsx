"use client";

import {createContext, useContext, useId, useMemo, useState} from 'react';
import {Bot, ChevronDown} from 'lucide-react';
import {sidebarPreferenceKey,useSidebarPreference} from '@/lib/sidebar-state';

const AgentsSidebarContext = createContext<{
  target: HTMLDivElement | null;
  setTarget: (target: HTMLDivElement | null) => void;
  preferenceKey: string | null;
} | null>(null);

/** One stable portal destination in the app's navigation sidebar. Collapsing
 * either sidebar only changes visibility; it never remounts job workers. */
export function AgentsSidebarProvider({children,ownerId=''}: {children: React.ReactNode;ownerId?:string}) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const value = useMemo(() => ({target, setTarget,preferenceKey:sidebarPreferenceKey(ownerId,'agents')}), [target,ownerId]);
  return <AgentsSidebarContext.Provider value={value}>{children}</AgentsSidebarContext.Provider>;
}

export function useAgentsSidebarTarget() {
  return useContext(AgentsSidebarContext)?.target ?? null;
}

export function AgentsSidebarSection() {
  const context = useContext(AgentsSidebarContext);
  const [open, setOpen] = useSidebarPreference(context?.preferenceKey??null,true);
  const id = useId();
  if (!context) return null;
  return <section className="mt-3 border-y border-sidebar-foreground/10 py-2" aria-label="Agents workspace">
    <button type="button" aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] font-medium hover:bg-sidebar-item-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Bot size={16} aria-hidden />
      <span className="flex-1">Agents working</span>
      <ChevronDown size={15} aria-hidden className={open ? '' : '-rotate-90'} />
    </button>
    <div id={id} hidden={!open}>
      <div ref={context.setTarget} className="max-h-[50dvh] min-w-0 overflow-y-auto overscroll-contain px-1 pb-2">
        <p className="hidden px-2 py-2 text-xs text-sidebar-muted only:block">No saved agents for this chat.</p>
      </div>
    </div>
  </section>;
}
