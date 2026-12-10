/** A fresh navigation target is necessary even when a saved chat still mounts
 * the root route after history.replaceState. It also remounts an empty home chat. */
export function newChatHref(nonce = crypto.randomUUID()): string {
  return '/?newChat=' + encodeURIComponent(nonce);
}

export function newChatInstanceKey(value: string | string[] | undefined): string {
  const nonce = Array.isArray(value) ? value[0] : value;
  return nonce && /^[a-f0-9-]{36}$/i.test(nonce) ? 'new-chat:' + nonce : 'new-chat';
}
