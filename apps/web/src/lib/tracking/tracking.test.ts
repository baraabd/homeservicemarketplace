import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../api';
import { attribute, campaign, trackingPage, referrerHost } from './attribution';
import { ESSENTIAL_ONLY, saveChoice, sessionHeader } from './consent';
import { observePage } from './engagement';
import { observeFriction } from './friction';
import { currentSession } from './session';
import { flush, resetJourney, identify } from './transport';
import { authFailure, feedback, progress } from './registration';
import { storeDestination } from '../../app/features/landing/app-destinations';
import { appLink } from '../../runtime/links';
import { smartDestination } from './resolve';
import type { TrackingClientEvent } from '@homeservicemarketplace/contracts';

const approved = { ...ESSENTIAL_ONLY, analytics: true };
const send = vi.fn<typeof fetch>();
let mock: MockAdapter;
function payloads() {
  return send.mock.calls.map(
    ([, init]) =>
      JSON.parse(String(init?.body)) as {
        events?: TrackingClientEvent[];
        step_name?: string;
        contact?: string;
        reason?: string;
      },
  );
}
function events() {
  return payloads().flatMap((payload) => payload.events ?? []);
}
beforeEach(() => {
  mock = new MockAdapter(api);
  saveChoice(ESSENTIAL_ONLY);
  send.mockReset().mockResolvedValue(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', send);
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  resetJourney(false);
  saveChoice(ESSENTIAL_ONLY);
  mock.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('private campaign handling', () => {
  it('ignores click identifiers without ad permission and never keeps personal fields', () => {
    const params = new URLSearchParams(
      'utm_source=web&utm_content=a%40example.org&utm_term=12-345-67890&fbclid=campaign_1&token=dont-record&gclid=click_2&ttclid=third',
    );
    expect(campaign(params, false)).toEqual({ source: 'web' });
    expect(campaign(params, true)).toEqual({
      source: 'web',
      fbclid: 'campaign_1',
      gclid: 'click_2',
      ttclid: 'third',
    });
    expect(referrerHost('https://outside.test/private?token=sample')).toBe('outside.test');
    expect(trackingPage('/home/messages/identify-me')).toMatchObject({ path: '/home/messages' });
    expect(trackingPage('/provider/verification?otp=123456').path).toBe('/other');
    expect(trackingPage('/select', '#how').page_group).toBe('how_it_works');
  });
  it('keeps the first campaign and updates only the last on an attributed revisit', () => {
    const state = attribute(undefined, { source: 'one' }, 'spring');
    expect(attribute(state, {})).toBe(state);
    expect(attribute(state, { source: 'two' }, 'summer')).toEqual({
      first: { source: 'one' },
      last: { source: 'two' },
      slug: 'summer',
    });
  });
  it('rotates a stale session without dropping a consented first touch', () => {
    vi.useFakeTimers();
    saveChoice(approved);
    window.history.replaceState(null, '', '/?utm_source=one&bm_link=spring');
    const start = currentSession('visitor');
    vi.advanceTimersByTime(31 * 60_000);
    window.history.replaceState(null, '', '/signup?utm_source=two');
    const next = currentSession('provider');
    expect(next?.session_id).not.toBe(start?.session_id);
    expect(next?.anonymous_id).toBe(start?.anonymous_id);
    expect(next?.context).toMatchObject({
      utm_first: { source: 'one' },
      utm_last: { source: 'two' },
    });
  });
  it('never sends tracking, writes IDs or links to an authenticated account before consent', async () => {
    expect(currentSession('provider')).toBeUndefined();
    expect(observePage('provider')).toBeUndefined();
    await progress('provider', 'signup_started');
    await feedback('signup_started');
    await identify('provider');
    expect(sessionHeader()).toBeUndefined();
    expect(mock.history.post).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    expect(localStorage.getItem('bm.device.v1')).toBeNull();
    expect(sessionStorage.getItem('bm.session.v1')).toBeNull();
  });
  it('does not expose the session capability to Google Play even on marketing opt-in', () => {
    window.history.replaceState(null, '', '/?utm_campaign=Summer&bm_link=offer');
    const store = 'https://play.google.com/store/apps/details?id=com.bamrak.client';
    saveChoice(approved);
    expect(storeDestination(store, 'seeker')).toBe(store);
    saveChoice({ ...approved, marketing: true });
    const session = currentSession('customer')!;
    const outbound = new URL(storeDestination(store, 'seeker'));
    const fields = new URLSearchParams(outbound.searchParams.get('referrer')!);
    expect(fields.get('session_id')).toBe(session.session_id);
    expect(fields.get('utm_campaign')).toBe('Summer');
    expect(fields.get('bm_link')).toBe('offer');
    expect(outbound.href).not.toContain(session.session_token);
    expect(outbound.href).not.toContain(session.anonymous_id);
  });
  it.each([
    ['?ref=y27-%208k4m2p', '/explore/pro?ref=Y278K4M2P'],
    ['?ref=r27-%208k4m2p', '/explore/pro'],
    ['?ref=1234abcd5678&token=private&returnTo=/admin#secret', '/explore/pro?ref=1234ABCD5678'],
    ['?ref=1234abcd5678&ref=111111111111', '/explore/pro'],
    ['?ref=abc%2F123', '/explore/pro'],
  ])(
    'opens professional invitations without a campaign read or a claim for %s',
    async (query, expected) => {
      const origin = 'https://bamrak.example';
      const url = origin + '/r/provider/invitation' + query;
      expect(appLink(url, origin, 'unified')).toBe(expected);
      expect(appLink(url, origin, 'seeker')).toBeNull();
      expect(appLink(url, 'https://different.example', 'unified')).toBeNull();
      expect(await smartDestination('invitation', 'provider', new Request(url))).toBe(expected);
      expect(mock.history.get).toHaveLength(0);
      expect(mock.history.post).toHaveLength(0);
    },
  );
  it('preserves ordinary campaign links that do not contain a referral parameter', () => {
    const origin = 'https://bamrak.example';
    const path = '/r/provider/invitation?utm_source=local';
    expect(appLink(origin + path, origin, 'unified')).toBe(path);
  });
  it('keeps universal links role-specific and refuses untrusted destinations', async () => {
    const origin = 'https://bamrak.example';
    expect(appLink(origin + '/r/provider/offer', origin, 'provider')).toBe('/r/provider/offer');
    expect(appLink(origin + '/r/provider/offer', origin, 'seeker')).toBeNull();
    expect(
      appLink(
        origin + '/r/customer/offer?token=secret&utm_medium=social&gclid=x',
        origin,
        'seeker',
      ),
    ).toBe('/r/customer/offer?utm_medium=social');
    expect(appLink(origin + '/r/customer/../../admin', origin, 'seeker')).toBeNull();
    mock
      .onGet('/v1/tracking/resolve/offer')
      .reply(200, { slug: 'offer', destinationUrl: '//outside.example/' });
    expect(
      await smartDestination('offer', 'provider', new Request(origin + '/r/provider/offer')),
    ).toBe('/select');
  });
});

describe('consented engagement and signup', () => {
  beforeEach(() => saveChoice(approved));
  it('counts thresholds once per view and stops a heartbeat while idle or hidden', () => {
    vi.useFakeTimers();
    let hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const area = document.createElement('main');
    Object.defineProperties(area, { clientHeight: { value: 300 }, scrollHeight: { value: 1300 } });
    document.body.append(area);
    const stop = observePage('visitor')!;
    for (const top of [251, 750, 300, 920, 999]) {
      area.scrollTop = top;
      area.dispatchEvent(new Event('scroll'));
    }
    vi.advanceTimersByTime(40_000);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(80_000);
    stop();
    const all = events();
    const views = all.filter((event) => event.event_name === 'page_view');
    expect(views).toHaveLength(1);
    const depths = all
      .filter((event) => event.event_name === 'scroll_depth')
      .map((event) => event.properties.depth);
    expect(depths).toEqual([25, 50, 75, 90]);
    const beats = all.filter((event) => event.event_name === 'engagement_heartbeat');
    expect(beats.reduce((total, event) => total + event.properties.active_duration_ms, 0)).toBe(
      30_000,
    );
    expect(
      beats.every((event) => event.properties.page_view_id === views[0].properties.page_view_id),
    ).toBe(true);
  });
  it('replays the same event with the original idempotency key and discards queued events after withdrawal', async () => {
    vi.useFakeTimers();
    send.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    const stop = observePage('customer')!;
    flush();
    await vi.advanceTimersByTimeAsync(1100);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][1]?.body).toBe(send.mock.calls[1][1]?.body);
    saveChoice(ESSENTIAL_ONLY);
    resetJourney(true);
    stop();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][0]).toMatch(/tracking\/withdraw$/);
    expect(sessionHeader()).toBeUndefined();
  });
  it('uses the dedicated contact endpoint, includes only enumerated errors and never sends OTP bytes or raw errors', async () => {
    await progress('provider', 'signup_started');
    await progress('provider', 'signup_started');
    await progress('provider', 'contact_entered', 'test@example.org');
    await feedback('otp_sent', 'otp_problem');
    authFailure('provider', true, {
      response: {
        status: 401,
        data: { error: { code: 'AUTH_OTP_INVALID', message: 'bad 123456' } },
        headers: { authorization: 'Bearer secret' },
      },
    });
    flush();
    expect(payloads().filter((payload) => payload.step_name === 'signup_started')).toHaveLength(1);
    expect(payloads()[1].contact).toBe('test@example.org');
    expect(send.mock.calls[1][0]).toMatch(/leads\/progress$/);
    expect(send.mock.calls[1][1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    expect(payloads()[2].reason).toBe('otp_problem');
    expect(events()[0]).toMatchObject({
      event_name: 'registration_error',
      properties: { error_code: 'otp_invalid_or_expired', http_status: 401 },
    });
    expect(JSON.stringify(events())).not.toMatch(/test@|bad 123456|secret/);
  });
  it('does not refresh login on identity failure and binds the write capability only to first-party registration mutations', async () => {
    mock.onPost('/v1/tracking/identify').reply(401, {});
    let header: unknown;
    mock.onPost('/v1/auth/register').reply((config) => {
      header = config.headers?.['X-Tracking-Session'];
      return [200, {}];
    });
    await identify('provider');
    expect(mock.history.post).toHaveLength(1);
    await api.post('/v1/auth/register', {});
    expect(header).toBe(sessionHeader());
    expect(String(header)).toHaveLength(73);
    saveChoice(ESSENTIAL_ONLY);
    await api.post('/v1/auth/register', {});
    expect(header).toBeUndefined();
  });
  it('detects dead and rage clicks, a validation loop and one exit attempt with no DOM text in the event', () => {
    mock.onGet('/v1/tracking/rules').reply(200, { providerHesitationSeconds: 10 });
    const prompt = vi.fn();
    const stop = observeFriction('contact_entered', 'credentials', prompt)!;
    const control = document.createElement('button');
    control.disabled = true;
    control.dataset.invalidField = 'password';
    control.textContent = 'never collect this';
    document.body.append(control);
    for (let i = 0; i < 3; i++)
      control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    window.dispatchEvent(new Event('bm:signup-exit'));
    window.dispatchEvent(new Event('bm:signup-exit'));
    stop();
    expect(prompt).toHaveBeenCalledOnce();
    expect(
      events()
        .filter((event) => event.event_name === 'ux_friction_detected')
        .map((event) => event.properties.kind),
    ).toEqual(['dead_click', 'rage_click', 'exit_intent_on_signup']);
    expect(events()).toContainEqual(
      expect.objectContaining({
        event_name: 'registration_error',
        properties: expect.objectContaining({
          field_name: 'password',
          error_code: 'validation_loop',
        }),
      }),
    );
    expect(JSON.stringify(events())).not.toContain('never collect');
  });
});

it('retains the public campaign pages without leaking unlisted city or professional paths', () => {
  expect(trackingPage('/apps/professional').page_group).toBe('app_guide');
  expect(trackingPage('/cities/damascus/electrical').page_group).toBe('city');
  expect(trackingPage('/guides').page_group).toBe('editorial');
  for (const path of [
    '/cities/untrusted',
    '/professionals/f8aacb51-3696-40bf-81d9-b71ad55aa4af',
    '/apps/customer?id=private',
  ]) {
    expect(trackingPage(path).path).toBe('/other');
  }
});
