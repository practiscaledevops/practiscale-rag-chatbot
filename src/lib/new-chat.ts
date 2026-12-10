/** A fresh navigation target is necessary even when a saved chat still mounts
 * the root route after history.replaceState. It also remounts an empty home chat. */
export function newChatHref(nonce = crypto.randomUUID()): string {
  return '/?newChat=' + encodeURIComponent(nonce);
}

export function newChatInstanceKey(value: string | string[] | undefined): string {
  const nonce = Array.isArray(value) ? value[0] : value;
  return nonce && /^[a-f0-9-]{36}$/i.test(nonce) ? 'new-chat:' + nonce : 'new-chat';
}

/** Client routing preserves live chat runners. If it makes no navigation,
 * recover through the browser's native navigation rather than leaving a dead control. */
export function navigateToNewChat(push: (href:string)=>void, location: Pick<Location,'href'|'assign'> = window.location): void {
  const href=newChatHref();
  const initialHref=location.href;
  const target=new URL(href,location.href);
  try { push(href); } catch { location.assign(href); return; }
  setTimeout(()=>{
    const current=new URL(location.href);
    const reached=current.pathname===target.pathname&&current.searchParams.get('newChat')===target.searchParams.get('newChat');
    if(!reached&&location.href===initialHref)location.assign(href);
  },1500);
}
