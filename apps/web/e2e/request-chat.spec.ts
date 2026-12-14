import { expect, test, type Page } from '@playwright/test';
import type { ConversationSummary, MessageListResponse } from '@homeservicemarketplace/contracts';
import { expectNoHorizontalPageOverflow, expectVisibleFocusIndicator } from './fixtures';
import { installProviderMarketWorkspace } from './provider-market-fixtures';

const now = new Date().toISOString();
const rooms: ConversationSummary[] = ['kitchen', 'bathroom', 'entrance'].map((id, index) => ({
  id,
  requestId: 'request-' + id,
  bookingId: index === 1 ? 'appointment' : null,
  serviceName: 'Plumbing',
  serviceNameAr: 'إصلاح تسربات المياه وتمديدات الصرف الصحي',
  otherParticipant: {
    displayName: index === 2 ? 'Huda O.' : 'سارة أ.',
    initials: index === 2 ? 'HO' : 'سأ',
    avatarUrl: null,
  },
  lastMessageBody: ['هل يمكن إصلاح تسرب المياه في المطبخ؟', 'I am on my way.', 'متى ستصل؟'][index],
  lastMessageAt: now,
  unreadCount: index === 1 ? 0 : 1,
  createdAt: now,
  updatedAt: now,
}));

async function inbox(page: Page, side: 'home' | 'provider', lang: 'ar' | 'en') {
  await installProviderMarketWorkspace(page, lang);
  const api = '/v1/' + (side === 'home' ? 'me' : 'provider') + '/conversations';
  const viewed: string[] = [];
  await page.route(
    (url) => url.pathname === api || url.pathname.startsWith(api + '/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === api) return route.fulfill({ json: { items: rooms, nextCursor: null } });
      const room = rooms.find(({ id }) => path.startsWith(api + '/' + id + '/'));
      if (!room) return route.fulfill({ status: 404 });
      if (path.endsWith('/read')) return route.fulfill({ json: { lastReadAt: now } });
      viewed.push(room.id);
      const json: MessageListResponse = {
        items: [
          {
            id: 'm-' + room.id,
            sentByMe: false,
            senderRole: side === 'home' ? 'PROVIDER' : 'SEEKER',
            body: room.lastMessageBody!,
            createdAt: now,
          },
        ],
        nextCursor: null,
        inquiry: {
          canReply: room.id !== 'entrance',
          ...(room.id === 'entrance' && { reason: 'PAID_PLAN_REQUIRED' as const }),
          requestId: room.requestId!,
          phase: room.bookingId ? 'BOOKING' : 'BID',
          serviceName: room.serviceName!,
          serviceNameAr: room.serviceNameAr!,
          otherParticipant: room.otherParticipant,
        },
      };
      return route.fulfill({ json });
    },
  );
  await page.goto('/' + side + '/messages');
  await expect(page.getByTestId('chat-conversation-kitchen')).toBeVisible();
  expect(viewed).toEqual([]);
  return viewed;
}

for (const side of ['provider', 'home'] as const) {
  for (const lang of ['en', 'ar'] as const) {
    test(
      side +
        ' ' +
        lang +
        ' keeps the selected request, back navigation and read-only state independent',
      async ({ page }) => {
        const viewed = await inbox(page, side, lang);
        const row = (id: string) => page.getByTestId('chat-conversation-' + id);
        const back = page.getByRole('button', {
          name: lang === 'ar' ? 'العودة إلى المحادثات' : 'Back to conversations',
        });
        await expectNoHorizontalPageOverflow(page);
        await expectVisibleFocusIndicator(row('kitchen'), 'request row');
        await row('kitchen').press('Enter');
        await expect(page.getByTestId('chat-message')).toContainText('المطبخ');
        await page.getByRole('textbox').fill('only in the first room');
        await back.press('Enter');
        await expect(page).toHaveURL(new RegExp('/' + side + '/messages$'));
        await expect(row('bathroom')).toBeVisible();
        await row('bathroom').click();
        await expect(page.getByRole('textbox')).toHaveValue('');
        await page.reload();
        await expect(page.getByTestId('chat-message')).toHaveCount(1);
        await expect(page.getByTestId('chat-message')).toContainText('I am on my way.');
        await expect(page.getByRole('textbox')).toBeInViewport();
        await expectNoHorizontalPageOverflow(page);
        expect(viewed).not.toContain('entrance');
        await back.click();
        await row('entrance').click();
        await expect(
          page.getByRole('status').filter({ hasText: lang === 'ar' ? 'للقراءة فقط' : 'Read only' }),
        ).toBeVisible();
        await expect(page.getByRole('textbox')).toHaveCount(0);
        await expectNoHorizontalPageOverflow(page);
      },
    );
  }
}
