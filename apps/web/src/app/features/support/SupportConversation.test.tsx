import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupportMessageView } from '@homeservicemarketplace/contracts';

import { SupportConversation } from './SupportConversation';

const first: SupportMessageView = {
  id: 'm1',
  authorRole: 'REQUESTER',
  body: 'Please help',
  createdAt: '2026-12-06T09:00:00Z',
};
const base = {
  messages: [first],
  lang: 'en' as const,
  ownRole: 'REQUESTER' as const,
  body: 'My message',
  onBodyChange: () => {},
  onTyping: () => {},
  canReply: true,
  busy: false,
  typing: false,
};

afterEach(() => vi.restoreAllMocks());

describe('Support conversation interaction', () => {
  it('sends on desktop Enter, preserves Shift+Enter and ignores repeats and IME composition', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: query === '(pointer: fine)' }) as MediaQueryList,
    );
    const send = vi.fn();
    render(<SupportConversation {...base} onSend={send} />);
    const input = screen.getByRole('textbox');
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Enter', repeat: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('keeps mobile Enter for a newline and uses the explicit Send button', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const send = vi.fn();
    render(<SupportConversation {...base} onSend={send} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledOnce();
  });

  it('does not send an empty or already submitting message from the keyboard', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const send = vi.fn();
    const view = render(<SupportConversation {...base} busy onSend={send} />);
    expect(screen.getByRole('textbox')).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    view.rerender(<SupportConversation {...base} body="   " onSend={send} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('preserves older-message scroll, announces arrivals, then follows the requester’s own reply', async () => {
    const view = render(<SupportConversation {...base} onSend={() => {}} />);
    const list = screen.getByTestId('support-message-list');
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 300 },
    });
    await waitFor(() => expect(list.scrollTop).toBe(1000));
    list.scrollTop = 100;
    fireEvent.scroll(list);
    const reply: SupportMessageView = {
      ...first,
      id: 'm2',
      authorRole: 'SUPPORT',
      body: 'Checking now',
    };
    view.rerender(<SupportConversation {...base} messages={[first, reply]} onSend={() => {}} />);
    const unread = await screen.findByRole('button', { name: 'New messages (1)' });
    expect(list.scrollTop).toBe(100);
    fireEvent.click(unread);
    expect(list.scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: /New messages/ })).toBeNull();

    list.scrollTop = 50;
    fireEvent.scroll(list);
    view.rerender(
      <SupportConversation
        {...base}
        messages={[first, reply, { ...first, id: 'm3', body: 'Thanks' }]}
        onSend={() => {}}
      />,
    );
    await waitFor(() => expect(list.scrollTop).toBe(1000));
    expect(list.contains(screen.getByTestId('support-composer'))).toBe(false);
  });

  it('shows typing in the opposite role’s language and removes the composer when replying is unavailable', () => {
    const view = render(<SupportConversation {...base} lang="ar" typing onSend={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('فريق الدعم يكتب');
    view.rerender(
      <SupportConversation
        {...base}
        ownRole="SUPPORT"
        lang="ar"
        typing
        canReply={false}
        onSend={() => {}}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('صاحب الطلب يكتب');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
