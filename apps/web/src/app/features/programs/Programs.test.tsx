import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MyPrograms } from '@homeservicemarketplace/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import Invitation from './Invitation';
import Rewards from './Rewards';
import { invitationTarget } from './programs';

const programs: MyPrograms = {
  settings: {
    version: 1,
    foundersEnabled: true,
    ambassadorsEnabled: true,
    referralsEnabled: true,
    founderLimit: 1000,
    founderMonths: 3,
    referralDays: 15,
    milestoneCount: 5,
    milestoneDays: 30,
    ambassadorDays: 3,
    weeklyGoal: 10,
    planCode: 'pro',
  },
  founderCount: 2,
  eligible: true,
  founder: true,
  code: 'AABBCC012345',
  referred: false,
  referrals: { qualified: 3, pending: 4, rejected: 2 },
  ambassador: null,
  rewards: [
    {
      id: '1',
      kind: 'FOUNDER',
      planCode: 'pro',
      status: 'GRANTED',
      days: 90,
      startsAt: '2026-01-01T10:00:00Z',
      endsAt: '2026-04-01T10:00:00Z',
      createdAt: '2026-01-01T10:00:00Z',
    },
    {
      id: '2',
      kind: 'MILESTONE',
      planCode: 'pro_plus',
      status: 'REVOKED',
      days: 30,
      startsAt: null,
      endsAt: null,
      createdAt: '2026-01-02T10:00:00Z',
    },
    {
      id: '3',
      kind: 'REFERRAL',
      planCode: 'pro',
      status: 'PENDING',
      days: 15,
      startsAt: null,
      endsAt: null,
      createdAt: '2026-01-03T10:00:00Z',
    },
  ],
};
const endpoint = '/v1/me/programs';
const invitation = '/provider/invitation?ref=' + programs.code;
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => {
  cleanup();
  mock.restore();
  vi.restoreAllMocks();
});

function visit(path = '/provider/profile/rewards', lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <LanguageProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/provider/invitation" element={<Invitation />} />
            <Route path="/provider/profile/rewards" element={<Rewards userId="member" />} />
            <Route path="/provider" element={<p>Provider workspace</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

describe('Professional invitations', () => {
  it.each([
    '',
    '?ref=123',
    '?ref=DEADBEAF1234&ref=ABCDEF123456',
    '?ref=https://example.com',
    '?ref=AA%2FBBCC012345',
  ])('does not forward untrusted invitation %s', (search) => {
    expect(invitationTarget(search)).toBe('/provider');
  });

  it('only claims an invitation after explicit confirmation and recovers from transport failures', async () => {
    mock
      .onPost(endpoint + '/claim')
      .replyOnce(503, { message: 'internal' })
      .onPost(endpoint + '/claim')
      .reply(201, { ok: true });
    visit(invitation);
    const accept = screen.getByRole('button', { name: 'Accept invitation' });
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(accept);
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection');
    expect(screen.queryByText('internal')).toBeNull();
    fireEvent.click(accept);
    expect(await screen.findByRole('status')).toHaveTextContent('Invitation accepted');
    expect(mock.history.post).toHaveLength(2);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ code: programs.code });
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Provider workspace')).toBeVisible();
  });

  it('allows skipping without a write', async () => {
    visit(invitation, 'ar');
    fireEvent.click(screen.getByRole('button', { name: 'متابعة دون دعوة' }));
    expect(await screen.findByText('Provider workspace')).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
  });

  it('copies a public link only and shows server-issued membership and historical statuses', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    mock.onGet(endpoint).reply(200, programs);
    visit();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy invite link' }));
    await screen.findByText('Link copied');
    const url = new URL(write.mock.calls[0][0]);
    expect(url.pathname + url.search).toBe('/r/provider/invitation?ref=AABBCC012345');
    expect(screen.getByRole('link', { name: 'Share on WhatsApp' }).getAttribute('href')).toContain(
      encodeURIComponent(url.href),
    );
    for (const label of [
      'Founding professional',
      'In review',
      'Granted',
      'Revoked',
      'Gold · 30 days',
    ])
      expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText('Qualified').parentElement).toHaveTextContent('3');
  });

  it('submits a trimmed area, keeps input on failure and replaces the form only after server confirmation', async () => {
    mock
      .onGet(endpoint)
      .replyOnce(200, programs)
      .onGet(endpoint)
      .reply(200, {
        ...programs,
        ambassador: { governorate: 'حلب', area: 'الأشرفية', status: 'PENDING', weeklyQualified: 0 },
      })
      .onPost(endpoint + '/ambassador')
      .replyOnce(503)
      .onPost(endpoint + '/ambassador')
      .reply(201, { ok: true });
    visit(undefined, 'ar');
    const select = await screen.findByRole('combobox', { name: 'المحافظة' });
    expect(screen.getAllByRole('option')).toHaveLength(15);
    fireEvent.change(select, { target: { value: 'حلب' } });
    fireEvent.change(screen.getByLabelText('الحي أو البلدة'), {
      target: { value: '  الأشرفية  ' },
    });
    const apply = screen.getByRole('button', { name: 'تقديم طلب السفير' });
    fireEvent.click(apply);
    await screen.findByRole('alert');
    expect(screen.getByLabelText('الحي أو البلدة')).toHaveValue('  الأشرفية  ');
    fireEvent.click(apply);
    expect(await screen.findByText('الطلب قيد المراجعة')).toBeVisible();
    expect(JSON.parse(mock.history.post[1].data)).toEqual({ governorate: 'حلب', area: 'الأشرفية' });
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('shows weekly progress and protects eligibility when the program is disabled', async () => {
    mock
      .onGet(endpoint)
      .replyOnce(200, {
        ...programs,
        ambassador: { governorate: 'حلب', area: 'Ashrafieh', status: 'ACTIVE', weeklyQualified: 6 },
      })
      .onGet(endpoint)
      .reply(200, {
        ...programs,
        founder: false,
        eligible: false,
        code: null,
        settings: { ...programs.settings, ambassadorsEnabled: false },
      });
    visit();
    expect(await screen.findByRole('progressbar')).toHaveAttribute('value', '6');
    expect(screen.getByText('6 / 10')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('The ambassador program is paused.');
    expect(screen.queryByText('Founding professional')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy invite link' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('rejects a malformed response and retries without losing navigation', async () => {
    mock.onGet(endpoint).replyOnce(200, '<html>').onGet(endpoint).reply(200, programs);
    visit();
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByText('Founding professional')).toBeVisible());
  });
});
