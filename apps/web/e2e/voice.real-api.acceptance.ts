import { createRequire } from 'node:module';
import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  applySession,
  confirmCashPayment,
  leafCategoryId,
  pendingOffer,
  providerMoves,
  registerSeeker,
  scheduledBooking,
  workingProvider,
} from './booking-fixtures';
import { seedLanguage } from './fixtures';
import { api, REAL_API, type Jar } from './real-api';

// See playwright.voice.config.ts. Synthetic users on the disposable R25 stack only.
const web = process.env.E2E_BASE_URL ?? '';
test.beforeAll(() => {
  const { approvedFixtureDatabase } = createRequire(import.meta.url)(
    '../../../scripts/testing/email-auth-fixture.cjs',
  );
  approvedFixtureDatabase(process.env, 'r25');
  for (const origin of [web, REAL_API, process.env.E2E_MAILPIT]) {
    if (
      !origin ||
      !/^http:\/\/127\.0\.0\.1:\d{4,5}$/u.test(origin) ||
      new URL(origin).origin !== origin
    )
      throw new Error('Voice acceptance requires explicit loopback service origins.');
  }
});

declare global {
  interface Window {
    voiceTestPeer?: RTCPeerConnection;
  }
}

async function participant(browser: Browser, jar: Jar, path: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await applySession(context, jar);
  await seedLanguage(context, 'ar');
  await context.route('**/*', (route) =>
    [web, REAL_API].includes(new URL(route.request().url()).origin)
      ? route.continue()
      : route.abort(),
  );
  await context.routeWebSocket(
    (url) => url.hostname !== '127.0.0.1',
    (socket) => socket.close(),
  );
  await context.addInitScript(() => {
    // Observe the browser's own transport. Never replace SDP, candidates or media.
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        for (const server of config?.iceServers ?? []) {
          for (const url of [server.urls].flat()) {
            if (!/^(?:stun|turns?):127\.0\.0\.1:\d+(?:\?transport=(?:udp|tcp))?$/u.test(url))
              throw new Error('The voice test requires loopback ICE servers.');
          }
        }
        super(config);
        window.voiceTestPeer = this;
      }
    };
  });

  const page = await context.newPage();
  let connected = false;
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string' && payload.startsWith('42["connection.ack",'))
        connected = true;
    });
  });
  await page.goto(web + path);
  await expect.poll(() => connected, { message: 'Authenticated realtime session' }).toBe(true);
  return page;
}

async function receivedAudio(page: Page) {
  await expect(page.getByTestId('voice-call')).toHaveAttribute('data-phase', 'active');
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const stats = await window.voiceTestPeer?.getStats();
          let received = 0;
          stats?.forEach((report) => {
            if (report.type === 'inbound-rtp' && report.kind === 'audio')
              received += report.bytesReceived;
          });
          return received;
        }),
      { message: 'Real incoming WebRTC audio' },
    )
    .toBeGreaterThan(0);
  await expect(page.getByTestId('voice-audio')).toHaveJSProperty('paused', false);
  if (process.env.E2E_VOICE_RELAY === '1') {
    const type = await page.evaluate(() => {
      const transport = window.voiceTestPeer?.getSenders()[0]?.transport;
      return transport?.iceTransport.getSelectedCandidatePair()?.local?.type;
    });
    expect(type, 'Selected local ICE candidate').toBe('relay');
  }
}

async function talk(caller: Page, callee: Page, action: string) {
  await caller.getByTestId(action).click();
  await expect(callee.getByTestId('voice-call')).toHaveAttribute('data-phase', 'incoming');
  await callee.getByTestId('voice-accept').click();
  await Promise.all([caller, callee].map(receivedAudio));
}

async function ended(page: Page) {
  // Booking completion is rechecked on the next heartbeat, even without navigation.
  await expect
    .poll(() => page.evaluate(() => window.voiceTestPeer?.connectionState), {
      timeout: 25_000,
    })
    .toBe('closed');
  await page.getByTestId('voice-dismiss').click();
}

test('two-way booking voice, hangup, callback and revocation when work finishes', async ({
  browser,
}) => {
  const category = await leafCategoryId();
  const seeker = await registerSeeker('voice');
  const provider = await workingProvider(category, 'voice');
  const bookingId = await scheduledBooking(seeker, provider, category);

  const customer = await participant(browser, seeker.jar, '/home/bookings');
  const pro = await participant(browser, provider.jar, '/provider/bids');
  try {
    await customer.getByTestId(`booking-card-${bookingId}`).click();
    // A reply-only provider may answer a customer's call before the first text.
    await talk(customer, pro, 'booking-action-call');
    await customer.getByTestId('voice-mute').click();
    await expect(customer.getByTestId('voice-mute')).toHaveAttribute('aria-pressed', 'true');
    expect(
      await customer.evaluate(() => window.voiceTestPeer?.getSenders()[0]?.track?.enabled),
    ).toBe(false);
    await pro.getByTestId('voice-hangup').click();
    await Promise.all([customer, pro].map(ended));

    const room = await api<{ conversation: { id: string } }>(seeker.jar, '/v1/me/conversations', {
      method: 'POST',
      body: { bookingId },
    });
    expect(room.status).toBe(200);
    const id = room.body.conversation.id;
    const message = await api(seeker.jar, `/v1/me/conversations/${id}/messages`, {
      method: 'POST',
      body: { body: 'Please call me back.' },
    });
    expect(message.status).toBe(201);
    await pro.goto(`${web}/provider/messages/${id}`);
    await talk(pro, customer, 'chat-call');
    await providerMoves(provider, bookingId, 'start');
    await providerMoves(provider, bookingId, 'complete');
    await confirmCashPayment(seeker, bookingId);
    await Promise.all([customer, pro].map(ended));
    await expect(customer.getByTestId('booking-contact-closed')).toBeVisible();
    await expect(customer.getByTestId('booking-action-message')).toHaveCount(0);
    await expect(customer.getByTestId('booking-action-call')).toHaveCount(0);
    await expect(pro.getByTestId('chat-message').getByText('Please call me back.')).toBeVisible();
    await expect(pro.getByTestId('chat-input')).toHaveCount(0);
    await expect(pro.getByTestId('chat-call')).toHaveCount(0);

    // The same pair can communicate about a new offer without unlocking the old job.
    const { bidId } = await pendingOffer(seeker, provider, category);
    const next = await api<{ conversation: { id: string; canCall: boolean } }>(
      seeker.jar,
      `/v1/me/conversations/bids/${bidId}`,
      { method: 'POST' },
    );
    expect(next.status).toBe(200);
    expect(next.body.conversation.id).not.toBe(id);
    expect(next.body.conversation.canCall).toBe(true);
    for (const [jar, actor] of [
      [seeker.jar, 'me'],
      [provider.jar, 'provider'],
    ] as const) {
      const path = `/v1/${actor}/conversations/${id}/messages`;
      const history = await api(jar, path);
      expect(history.status).toBe(200);
      expect(history.body).toMatchObject({ inquiry: { canReply: false, canCall: false } });
      const stale = await api(jar, path, { method: 'POST', body: { body: 'Another message.' } });
      expect(stale.status).toBe(403);
      const ice = await api(jar, `/v1/voice/ice?conversationId=${id}`);
      expect(ice.status).toBe(404);
    }
  } finally {
    await Promise.all([customer.context().close(), pro.context().close()]);
  }
});
