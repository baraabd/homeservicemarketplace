import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../../lib/api';
import { clearIntendedApp } from '../../../../lib/intended-app';
import { launchCatalog } from '../../../../test-support/launch-catalog';
import { Root, useRootContext } from '../../../Root';
import { writeDraft, type GuestDraft } from '../../guest-request/draft';
import ExploreLayout from '../../guest-request/ExploreLayout';
import { guestIntake } from '../../request-intake/guest-intake';
import { useRequestEntry } from '../request-entry';
import LocalPage from './LocalPage';
import NeighborhoodRequest from './NeighborhoodRequest';

type User = { id: string; status: string; roles: string[]; customerRoleRevoked?: boolean };
const auth = vi.hoisted(() => ({ user: null as User | null, isLoading: false }));
vi.mock('../../../../lib/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('../../voice/VoiceSession', () => ({ default: () => null }));
vi.mock('../../guest-request/draft', () => ({
  readDraft: vi.fn(async () => null),
  writeDraft: vi.fn(async (draft: GuestDraft) => draft),
  deleteDraft: vi.fn(async () => null),
}));

const city = { slug: 'aleppo', labelAr: 'حلب', labelEn: 'Aleppo' };
const neighborhood = { slug: 'hamdaniya', labelAr: 'الحمدانية', labelEn: 'Hamdaniya' };
const area = { city, neighborhood, service: 'flooring', acceptsRequests: true };
const lookup = '/v1/neighborhoods/aleppo/hamdaniya';
const handoff = '/r/customer/neighborhood/aleppo/hamdaniya';

function ReceiveRequest() {
  useRequestEntry(useRootContext().openWizard, true);
  return null;
}

function show(path = handoff + '/flooring') {
  const router = createMemoryRouter(
    [
      {
        Component: Root,
        children: [
          { path: '/cities/*', Component: LocalPage },
          {
            path: '/r/customer/neighborhood/:city/:neighborhood/:service?',
            Component: NeighborhoodRequest,
          },
          { path: '/home', Component: ReceiveRequest },
          {
            path: '/explore',
            Component: ExploreLayout,
            children: [{ index: true, Component: ReceiveRequest }],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe('Neighborhood request handoff', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    auth.user = null;
    mock = new MockAdapter(api);
    mock.onGet('/v1/services').reply(200, { items: launchCatalog });
  });
  afterEach(() => {
    cleanup();
    onlineManager.setOnline(true);
    mock.restore();
    clearIntendedApp();
    vi.clearAllMocks();
  });

  it('only offers full document links returned as public, canonical city guides', async () => {
    mock.onGet('/v1/directory').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/neighborhoods/aleppo').reply(200, {
      neighborhoods: [neighborhood, { ...neighborhood, slug: '../other', labelAr: 'مخفي' }],
    });
    show('/cities/aleppo');
    const nav = await screen.findByRole('navigation', { name: 'أدلة الأحياء' });
    expect(Array.from(nav.querySelectorAll('a'), (link) => link.getAttribute('href'))).toEqual([
      '/cities/aleppo/neighborhoods',
      '/cities/aleppo/neighborhoods/hamdaniya',
    ]);
  });

  it('requires confirmation, then opens editable guest notes without verifying a location', async () => {
    mock.onGet(lookup + '/flooring').reply(200, { ...area, verifiedNeighborhoodId: 'private' });
    const router = show();
    const button = await screen.findByRole('button', { name: 'تابع إلى تفاصيل الطلب' });
    expect(screen.getByText('الحمدانية')).toBeVisible();
    expect(document.head.querySelector('meta[name=robots]')).toHaveAttribute('content', 'noindex');
    expect(writeDraft).not.toHaveBeenCalled();
    expect(mock.history.get[0]).toMatchObject({
      withCredentials: false,
      url: lookup + '/flooring',
    });
    fireEvent.click(button);
    const input = await screen.findByDisplayValue('الحي: الحمدانية، حلب');
    fireEvent.change(input, { target: { value: 'تركيب أرضية' } });
    expect(input).toHaveValue('تركيب أرضية');
    await waitFor(() =>
      expect(writeDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          initialNotes: 'الحي: الحمدانية، حلب',
          categoryId: 'category-flooring',
          ownerId: null,
        }),
      ),
    );
    expect(router.state.location).toMatchObject({ pathname: '/explore', search: '', hash: '' });
    expect(router.state.location.state).toEqual({ requestEntry: expect.any(String) });
    expect(JSON.stringify(vi.mocked(writeDraft).mock.calls)).not.toContain('private');
    expect(mock.history.map((call) => call.url)).toEqual([lookup + '/flooring', '/v1/services']);
  });

  it('makes signed-in customers select a live specialty on overview links', async () => {
    localStorage.setItem('hsm.lang', 'en');
    auth.user = { id: 'customer', status: 'ACTIVE', roles: ['customer'] };
    mock.onGet(lookup).reply(200, { ...area, service: null });
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    mock.onGet('/v1/me/request-intakes/templates').reply(200, guestIntake.catalog);
    mock.onGet('/v1/me/request-intakes').reply(200, { items: [] });
    const router = show(handoff);
    const next = await screen.findByRole('button', { name: 'Continue to request details' });
    expect(next).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'category-flooring' } });
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expect(screen.getByRole('combobox')).toHaveValue('category-flooring');
    fireEvent.click(screen.getByTestId('lang-toggle'));
    fireEvent.click(next);
    expect(await screen.findByDisplayValue('Neighborhood: Hamdaniya, Aleppo')).toBeVisible();
    expect(router.state.location.pathname).toBe('/home');
    expect(mock.history.every((call) => call.method === 'get')).toBe(true);
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it.each([
    { acceptsRequests: false },
    { service: 'other' },
    { neighborhood: { ...neighborhood, slug: 'other' } },
    { city: { ...city, labelAr: null } },
  ])('refuses closed or mismatched context %j', async (changes) => {
    mock.onGet(lookup + '/flooring').reply(200, { ...area, ...changes });
    show();
    expect(await screen.findByText(/الطلب غير متاح/)).toBeVisible();
    expect(mock.history).toHaveLength(1);
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it('rejects encoded slugs before any API call', async () => {
    show(handoff + '%2Fprivate');
    expect(await screen.findByText(/الطلب غير متاح/)).toBeVisible();
    expect(mock.history).toHaveLength(0);
  });

  it.each([404, 410])('does not open a customer request after a %s response', async (status) => {
    mock.onGet(lookup + '/flooring').reply(status, area);
    show();
    expect(await screen.findByText(/الطلب غير متاح/)).toBeVisible();
    expect(mock.history).toHaveLength(1);
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it('rechecks a paused handoff when the device reconnects, without creating a draft', async () => {
    onlineManager.setOnline(false);
    mock.onGet(lookup + '/flooring').reply(200, area);
    show();
    expect(await screen.findByText(/أنت غير متصل/)).toBeVisible();
    expect(mock.history).toHaveLength(0);
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByRole('button', { name: 'تابع إلى تفاصيل الطلب' })).toBeEnabled();
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it('prevents a suspended account from starting the handoff', async () => {
    auth.user = { id: 'blocked', status: 'SUSPENDED', roles: ['customer'] };
    mock.onGet(lookup + '/flooring').reply(200, area);
    show();
    expect(await screen.findByRole('button', { name: 'تابع إلى تفاصيل الطلب' })).toBeDisabled();
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it('can retry temporary failures without bypassing account restrictions', async () => {
    auth.user = { id: 'revoked', status: 'ACTIVE', roles: ['customer'], customerRoleRevoked: true };
    mock
      .onGet(lookup + '/flooring')
      .replyOnce(503)
      .onGet(lookup + '/flooring')
      .reply(200, area);
    show();
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button'));
    expect(await screen.findByRole('button', { name: 'تابع إلى تفاصيل الطلب' })).toBeDisabled();
    expect(writeDraft).not.toHaveBeenCalled();
  });
});
