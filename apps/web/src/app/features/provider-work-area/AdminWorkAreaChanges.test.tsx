import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type {
  ListProviderWorkAreaChangesResponse,
  ProviderWorkAreaChange,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { AdminWorkAreaChanges } from './AdminWorkAreaChanges';

const QUEUE = '/v1/admin/provider-work-area-changes';
const REQUEST: ProviderWorkAreaChange = {
  id: 'change-1',
  providerProfileId: 'provider-1',
  providerDisplayName: 'Ada the provider',
  status: 'PENDING',
  previous: {
    countryCode: 'SA',
    country: 'Saudi Arabia',
    city: 'Riyadh',
    lat: 24.7,
    lng: 46.7,
    radiusKm: 15,
    timezone: 'Asia/Riyadh',
  },
  requested: {
    countryCode: 'SY',
    country: 'Syria',
    city: 'Damascus',
    lat: null,
    lng: null,
    radiusKm: 25,
    timezone: 'Asia/Damascus',
  },
  reason: 'Moving my workplace',
  decisionReason: null,
  createdAt: '2026-12-06T09:00:00.000Z',
  reviewedAt: null,
  availableActions: ['APPROVE', 'REJECT'],
};

let mock: MockAdapter;
let client: QueryClient;
let queue: ListProviderWorkAreaChangesResponse;

beforeEach(() => {
  localStorage.setItem('hsm.lang', 'en');
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  queue = { items: [REQUEST], nextCursor: null, canDecide: true };
  mock = new MockAdapter(api);
  mock.onGet(QUEUE).reply(() => [200, queue]);
});

afterEach(() => {
  mock.restore();
  client.clear();
  localStorage.removeItem('hsm.lang');
  vi.restoreAllMocks();
});

function mount(
  props: Parameters<typeof AdminWorkAreaChanges>[0] = {},
  entry = '/admin/work-area-changes',
) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <LanguageProvider>
        <QueryClientProvider client={client}>
          <AdminWorkAreaChanges {...props} />
        </QueryClientProvider>
      </LanguageProvider>
    </MemoryRouter>,
  );
}

describe('administrator work area decisions', () => {
  it('restores a filtered queue and carries its exact cursor through the dossier link', async () => {
    queue.items = [{ ...REQUEST, status: 'APPROVED', availableActions: [] }];
    const entry = '/admin/work-area-changes?status=APPROVED&cursor=older';
    mount({}, entry);
    const link = await screen.findByRole('link', { name: 'Open provider profile' });
    expect(mock.history.get[0].params).toEqual({ status: 'APPROVED', cursor: 'older', take: 20 });
    const target = new URL(link.getAttribute('href')!, 'https://example.com');
    expect(target.searchParams.get('returnTo')).toBe(entry);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'REJECTED' } });
    await waitFor(() =>
      expect(mock.history.get.at(-1)?.params).toEqual({ status: 'REJECTED', take: 20 }),
    );
  });

  it('scopes a dossier to its provider on the server and opens global requests separately', async () => {
    mount(
      { providerProfileId: 'provider-1' },
      '/admin/providers/provider-1?status=REJECTED&cursor=older',
    );
    await screen.findByRole('article');
    expect(mock.history.get[0].params).toEqual({
      status: 'PENDING',
      take: 20,
      providerProfileId: 'provider-1',
    });
    expect(screen.getByRole('link', { name: 'All work area requests' })).toHaveAttribute(
      'href',
      '/admin/work-area-changes',
    );
    expect(screen.queryByRole('link', { name: 'Open provider profile' })).not.toBeInTheDocument();
  });

  it.each([undefined, []])(
    'requires authoritative row actions even when the actor can decide other requests (%j)',
    async (availableActions) => {
      queue.items = [{ ...REQUEST, availableActions }];
      mount();
      await screen.findByRole('article');
      expect(screen.queryByRole('button', { name: 'Approve work area' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reject request' })).not.toBeInTheDocument();
    },
  );

  it('does not expose another provider’s row if a scoped response is inconsistent', async () => {
    mount({ providerProfileId: 'other-provider' });
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(mock.history.post).toHaveLength(0);
  });

  it('pauses embedded decision controls while the parent dossier is being refreshed', async () => {
    mount({ providerProfileId: 'provider-1', readOnly: true });
    await screen.findByRole('article');
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Approve work area' })).toBeDisabled();
    expect(mock.history.post).toHaveLength(0);
  });

  it.each(['approve', 'reject'] as const)(
    'shows both areas, requires a reason and applies %s only through the decision endpoint',
    async (action) => {
      mock.onPost(`${QUEUE}/change-1/${action}`).reply((config) => {
        expect(JSON.parse(config.data)).toEqual({ reason: 'Reviewed the requested location' });
        queue = { ...queue, items: [] };
        return [
          200,
          {
            request: {
              ...REQUEST,
              status: action === 'approve' ? 'APPROVED' : 'REJECTED',
              decisionReason: 'Reviewed the requested location',
            },
          },
        ];
      });
      mount();
      const card = await screen.findByRole('article');
      expect(within(card).getByRole('region', { name: 'Approved work area' })).toHaveTextContent(
        'Riyadh',
      );
      expect(within(card).getByRole('region', { name: 'Requested work area' })).toHaveTextContent(
        'Damascus',
      );
      expect(within(card).getByRole('region', { name: 'Requested work area' })).toHaveTextContent(
        'Asia/Damascus',
      );
      const decide = screen.getByRole('button', {
        name: action === 'approve' ? 'Approve work area' : 'Reject request',
      });
      expect(decide).toBeDisabled();
      fireEvent.change(
        screen.getByRole('textbox', { name: 'Decision reason (visible to the provider)' }),
        { target: { value: 'Reviewed the requested location' } },
      );
      fireEvent.click(decide);
      await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
      expect(
        screen.getByText(action === 'approve' ? 'Approved' : 'Rejected', { selector: 'p' }),
      ).toBeInTheDocument();
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.patch).toHaveLength(0);
    },
  );

  it('offers independent collapsed maps for the current and requested pins without decision rights', async () => {
    queue.canDecide = false;
    queue.items = [{ ...REQUEST, requested: { ...REQUEST.requested, lat: 33.5, lng: 36.3 } }];
    mount();
    const card = await screen.findByRole('article');
    for (const title of ['Approved work area', 'Requested work area']) {
      const area = within(card).getByRole('region', { name: title });
      const toggle = within(area).getByRole('button', { name: `Show map — ${title}` });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toHaveAttribute(
        'hidden',
      );
    }
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps the queue readable without offering decisions to a read-only administrator', async () => {
    queue.canDecide = false;
    mount();
    await screen.findByRole('article');
    expect(screen.queryByRole('button', { name: 'Approve work area' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject request' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('reloads a stale request after a conflict and never reports an uncommitted approval', async () => {
    mock.onPost(`${QUEUE}/change-1/approve`).reply(() => {
      queue = { ...queue, items: [] };
      return [409, {}];
    });
    mount();
    await screen.findByRole('article');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Reviewed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve work area' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed');
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(screen.queryByText('Approved', { selector: 'p' })).toBeNull();
  });

  it('discards stale decision controls when access is revoked during a refresh', async () => {
    mount();
    await screen.findByRole('article');
    mock.onGet(QUEUE).reply(403, {});
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('permission');
    expect(screen.queryByRole('article')).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('renders the Arabic review direction and the persisted rejection explanation', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    queue.items = [{ ...REQUEST, status: 'REJECTED', decisionReason: 'المنطقة غير متاحة حاليًا' }];
    mount();
    const card = await screen.findByRole('article');
    expect(screen.getByRole('region', { name: 'طلبات تغيير منطقة العمل' })).toHaveAttribute(
      'dir',
      'rtl',
    );
    expect(within(card).getByText(/المنطقة غير متاحة حاليًا/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'اعتماد منطقة العمل' })).toBeNull();
  });
});
