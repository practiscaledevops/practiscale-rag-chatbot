import { afterEach, expect, it, vi } from 'vitest';
import { newChatHref, newChatInstanceKey, navigateToNewChat } from '@/lib/new-chat';
afterEach(()=>vi.useRealTimers());
vi.mock('@/app/(app)/_components/ChatView',()=>({ChatView:()=>null}));
import NewChatPage from '@/app/(app)/page';

it('navigates to a fresh root target and gives each new chat an independent component instance',async()=>{
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  expect(newChatHref(first)).toBe('/?newChat='+first);
  expect(newChatHref(first)).not.toBe(newChatHref(second));
  const pageA=await NewChatPage({searchParams:Promise.resolve({newChat:first})});
  const pageB=await NewChatPage({searchParams:Promise.resolve({newChat:second})});
  expect(pageA.key).toBe(newChatInstanceKey(first));
  expect(pageA.key).not.toBe(pageB.key);
  expect(pageA.props.initialInput).toBeUndefined();
});

it('recovers a no-op client navigation natively without reloading a successful client navigation',async()=>{
  vi.useFakeTimers();
  const location={href:'https://brain.example/c/saved',assign:vi.fn()};const push=vi.fn();
  navigateToNewChat(push,location);await vi.advanceTimersByTimeAsync(1500);
  expect(location.assign).toHaveBeenCalledWith(push.mock.calls[0][0]);
  expect(push.mock.calls[0][0]).toMatch(/^\/\?newChat=[a-f0-9-]{36}$/);
  location.assign.mockClear();
  const successful=vi.fn((href:string)=>{location.href=new URL(href,location.href).href;});
  navigateToNewChat(successful,location);await vi.advanceTimersByTimeAsync(1500);
  expect(location.assign).not.toHaveBeenCalled();
});

it('does not trust arbitrary query keys and preserves explicitly seeded composer text',async()=>{
  expect(newChatInstanceKey('invalid')).toBe('new-chat');
  const page=await NewChatPage({searchParams:Promise.resolve({prompt:'Review this report',newChat:'invalid'})});
  expect(page.props.initialInput).toBe('Review this report');
});
