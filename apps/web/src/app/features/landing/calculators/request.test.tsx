import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../../lib/api';
import { clearIntendedApp } from '../../../../lib/intended-app';
import { launchCatalog } from '../../../../test-support/launch-catalog';
import { Root, useRootContext } from '../../../Root';
import { deleteDraft, readDraft, writeDraft, type GuestDraft } from '../../guest-request/draft';
import ExploreLayout from '../../guest-request/ExploreLayout';
import { guestIntake } from '../../request-intake/guest-intake';
import { useRequestEntry } from '../request-entry';
import { useCalculatorRequest } from './request';

type User = { id: string; roles: string[]; customerRoleRevoked?: boolean };
const auth = vi.hoisted(() => ({ user: null as User | null, isLoading: false }));
vi.mock('../../../../lib/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('../../voice/VoiceSession', () => ({ default: () => null }));
vi.mock('../../guest-request/draft', () => ({
  readDraft: vi.fn(async () => null),
  writeDraft: vi.fn(async (draft: GuestDraft) => draft),
  deleteDraft: vi.fn(async () => null),
}));

function Calculator({ slug, summary }: { slug: string; summary: string }) {
  const request = useCalculatorRequest(slug);
  return (
    <button disabled={request.disabled} onClick={() => request.start(summary)}>
      {request.serviceLabel ?? 'Choose'}
    </button>
  );
}

function ReceiveRequest() {
  useRequestEntry(useRootContext().openWizard, true);
  return null;
}

function show(slug: string, summary: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        Component: Root,
        children: [
          { path: '/tools', element: <Calculator slug={slug} summary={summary} /> },
          { path: '/home', Component: ReceiveRequest },
          {
            path: '/explore',
            Component: ExploreLayout,
            children: [{ index: true, Component: ReceiveRequest }],
          },
        ],
      },
    ],
    { initialEntries: ['/tools'] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe('Calculator to request wizard', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    auth.user = null;
    mock = new MockAdapter(api);
    mock.onGet('/v1/services').reply(200, { items: launchCatalog });
  });
  afterEach(() => {
    cleanup();
    mock.restore();
    clearIntendedApp();
    vi.clearAllMocks();
  });

  it('opens editable Arabic guest notes and keeps calculations out of the URL and history', async () => {
    const notes = 'المساحة التقديرية ٢٤ م²';
    const router = show('flooring', notes);
    fireEvent.click(await screen.findByRole('button', { name: 'الأرضيات' }));
    const input = await screen.findByDisplayValue(notes, {}, { timeout: 5000 });
    expect(input).toBeVisible();
    fireEvent.change(input, { target: { value: 'تعديل المساحة' } });
    expect(input).toHaveValue('تعديل المساحة');
    expect(router.state.location).toMatchObject({ pathname: '/explore', search: '', hash: '' });
    expect(router.state.location.state).toEqual({ requestEntry: expect.any(String) });
    expect(JSON.stringify(router.state.location)).not.toContain(notes);
    expect(mock.history.map((call) => call.url)).toEqual(['/v1/services']);
  });

  it('requires explicit consent before replacing an earlier guest draft', async () => {
    localStorage.setItem('hsm.lang', 'en');
    vi.mocked(readDraft).mockResolvedValueOnce({
      id: 'existing',
      ownerId: null,
      service: 'Solar energy',
      categoryId: 'category-solar-energy',
      initialNotes: 'Previous estimate',
    });
    show('solar-energy', 'New estimate');
    fireEvent.click(await screen.findByRole('button', { name: 'Solar energy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume draft' }));
    expect(
      await screen.findByDisplayValue('Previous estimate', {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.queryByDisplayValue('New estimate')).toBeNull();
    expect(deleteDraft).not.toHaveBeenCalled();
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps existing account drafts available without writing or publishing the calculation', async () => {
    localStorage.setItem('hsm.lang', 'en');
    auth.user = { id: 'customer', roles: ['customer'] };
    mock.onGet('/v1/me/addresses').reply(200, { items: [] });
    mock.onGet('/v1/me/request-intakes/templates').reply(200, guestIntake.catalog);
    mock.onGet('/v1/me/request-intakes').reply(200, {
      items: [
        {
          id: 'earlier',
          categoryId: 'category-masonry',
          review: { title: { en: 'Previous wall' } },
          updatedAt: '2026-12-01',
        },
      ],
    });
    const router = show('masonry', 'Wall estimate, 30 m²');
    fireEvent.click(await screen.findByRole('button', { name: 'Building and masonry' }));
    expect(await screen.findByText('Previous wall', {}, { timeout: 5000 })).toBeVisible();
    expect(screen.getByDisplayValue('Wall estimate, 30 m²')).toBeVisible();
    expect(router.state.location.pathname).toBe('/home');
    expect(mock.history.every((call) => call.method === 'get')).toBe(true);
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it.each(['interior-finishes', 'removed'])('requires a listed specialty for %s', async (slug) => {
    show(slug, 'تقدير الدهان ٤ لترات');
    const button = screen.getByRole('button', { name: 'Choose' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const picker = await screen.findByTestId('job-service-category');
    expect(picker).toHaveValue('');
    fireEvent.change(picker, { target: { value: 'category-painting' } });
    expect(
      await screen.findByDisplayValue('تقدير الدهان ٤ لترات', {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
  });

  it.each([
    { id: 'tech', roles: ['technical'] },
    { id: 'revoked', roles: ['customer'], customerRoleRevoked: true },
  ])('does not open a request for $id', async (user) => {
    auth.user = user;
    const router = show('painting', 'تقدير الدهان');
    const button = await screen.findByRole('button', { name: 'الدهان والديكور والأسقف' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(router.state.location.pathname).toBe('/tools');
  });
});
