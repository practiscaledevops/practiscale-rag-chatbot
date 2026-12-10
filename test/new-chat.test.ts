import { expect, it, vi } from 'vitest';
import { newChatHref, newChatInstanceKey } from '@/lib/new-chat';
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

it('does not trust arbitrary query keys and preserves explicitly seeded composer text',async()=>{
  expect(newChatInstanceKey('invalid')).toBe('new-chat');
  const page=await NewChatPage({searchParams:Promise.resolve({prompt:'Review this report',newChat:'invalid'})});
  expect(page.props.initialInput).toBe('Review this report');
});
