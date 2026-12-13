import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { SpecialtyQueue } from './SpecialtyQueue';

vi.mock('../../../lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'admin', roles: ['admin'] } }),
}));

const application = {
  id: 'application-id',
  providerProfileId: 'provider',
  providerDisplayName: 'Najjar',
  serviceCategoryId: 'c',
  serviceCategoryLabelAr: 'تركيب الخزائن',
  serviceCategoryLabelEn: 'Cabinetry',
  status: 'PENDING',
  createdAt: '2026-12-13T12:00:00Z',
  specialty: {
    planKey: 'basic',
    planVersion: 1,
    approvalMode: 'admin_low_priority',
    queuePriority: 'low',
    replacesCategoryId: 'joinery',
  },
};
let mock: MockAdapter;
let client: QueryClient;
beforeEach(() => {
  mock = new MockAdapter(api);
  mock
    .onGet('/v1/services')
    .reply(200, { items: [{ id: 'joinery', labelAr: 'النجارة', labelEn: 'Joinery' }] });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});
afterEach(() => {
  cleanup();
  mock.restore();
  client.clear();
});
const mount = (lang: 'ar' | 'en') =>
  render(
    <QueryClientProvider client={client}>
      <SpecialtyQueue lang={lang} />
    </QueryClientProvider>,
  );

describe('Annual specialty queue', () => {
  it('explains a replacement and applies one explicit admin decision', async () => {
    mock
      .onGet('/v1/admin/category-applications')
      .replyOnce(200, { items: [application], nextCursor: null });
    mock.onGet('/v1/admin/category-applications').reply(200, { items: [], nextCursor: null });
    mock.onPatch('/v1/admin/category-applications/application-id/review').reply(200, {});
    mount('ar');
    expect(await screen.findByText(/تركيب الخزائن/)).toBeInTheDocument();
    expect(await screen.findByText('النجارة')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'اعتماد' }));
    expect(mock.history.patch).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({ action: 'APPROVE' });
    expect(await screen.findByText('لا توجد طلبات في هذه القائمة.')).toBeInTheDocument();
  });
  it('shows a completed AI decision without manual action controls', async () => {
    mock.onGet('/v1/admin/category-applications').reply((config) => [
      200,
      {
        nextCursor: null,
        items:
          config.params.queue === 'ai'
            ? [
                {
                  ...application,
                  status: 'APPROVED',
                  specialty: {
                    ...application.specialty,
                    planKey: 'pro',
                    approvalMode: 'ai_auto',
                    aiConfidence: 0.98,
                  },
                },
              ]
            : [],
      },
    ]);
    mount('en');
    fireEvent.click(screen.getByRole('button', { name: 'AI approval history' }));
    expect(await screen.findByText(/AI confidence 98%/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(mock.history.patch).toHaveLength(0);
  });
});
