import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';

import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { AuthProvider, createAuthQueryClient } from '../../../lib/auth-provider';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { EcosystemProvider } from '../../context/EcosystemContext';
import { AdminDashboard } from './AdminDashboard';
import { WORKSPACE_COPY } from '../../features/disputes/workspace/copy';

// Sprint 6.3 compatibility workflow, reached through the explicit legacy disclosure.
// Sprint 12 has a separate inbox/command contract, tested at its actual route.
//
// What these tests pin:
//  - The Dispute Center tab renders a real, API-driven list (no mock).
//  - Status + priority filter chips trigger /v1/admin/disputes refetches.
//  - Opening a row fires GET /v1/admin/disputes/:id and shows the
//    detail drawer with the recentEvents timeline.
//  - Status / priority editor PATCHes /v1/admin/disputes/:id and the
//    table refetches via the invalidateQueries hook.
//  - The resolve form POSTs /v1/admin/disputes/:id/resolve.
//  - Terminal-state disputes show the "cannot edit" copy.

const ADMIN_ME = {
  id: 'u-admin-1',
  email: 'admin@admin.com',
  firstName: 'Admin',
  lastName: 'Admin',
  status: 'ACTIVE' as const,
  emailVerifiedAt: '2026-04-29T00:00:00.000Z',
  mfaEnabled: false,
  roles: ['admin' as const],
};

const DISPUTE = {
  id: 'dp-1',
  bookingId: 'bk-1',
  openedById: 'user-seeker-1',
  status: 'OPEN' as const,
  priority: 'MEDIUM' as const,
  reason: 'Provider was late',
  description: null,
  resolution: null,
  resolvedAt: null,
  resolvedById: null,
  createdAt: '2026-05-02T00:00:00.000Z',
  updatedAt: '2026-05-02T00:00:00.000Z',
};

const DISPUTE_DETAIL = {
  ...DISPUTE,
  recentEvents: [
    {
      id: 'de-1',
      type: 'OPENED' as const,
      actorUserId: 'admin-1',
      before: null,
      after: { status: 'OPEN' },
      message: null,
      createdAt: '2026-05-02T00:00:00.000Z',
    },
  ],
};

const RESOLVED_DISPUTE_DETAIL = {
  ...DISPUTE_DETAIL,
  status: 'RESOLVED_REFUND' as const,
  resolution: 'full refund',
  resolvedAt: '2026-05-02T01:00:00.000Z',
  resolvedById: 'u-admin-1',
};

function renderAdmin() {
  return render(
    <MemoryRouter>
      <AuthProvider client={qc}>
        <LanguageProvider>
          <EcosystemProvider>
            <AdminDashboard />
          </EcosystemProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>,
  );
}

let mock: MockAdapter;
let qc: QueryClient;
beforeEach(() => {
  mock = new MockAdapter(api);
  qc = createAuthQueryClient();
  localStorage.clear();
  mock.onGet('/v1/admin/dispute-workspaces/access').reply(200, { canRead: true });
  mock.onGet('/v1/admin/dispute-workspaces').reply(200, {
    counts: { all: 0, unassigned: 0, overdue: 0, appeals: 0 },
    items: [],
    nextCursor: null,
  });
});
afterEach(() => {
  mock.restore();
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
});

async function openDisputesTab() {
  fireEvent.click(screen.getByRole('button', { name: /Support & disputes|الدعم والنزاعات/i }));
  fireEvent.click(await screen.findByRole('link', { name: /^(Disputes|النزاعات)$/i }));
  await screen.findByTestId('admin-dispute-inbox');
  await screen.findByText(WORKSPACE_COPY.en.empty);
  const disclosure = screen.getByText(WORKSPACE_COPY.en.legacy).closest('details');
  if (!disclosure) throw new Error('Missing legacy compatibility disclosure');
  // jsdom does not dispatch the native toggle event after a summary click reliably.
  disclosure.open = true;
  fireEvent(disclosure, new Event('toggle'));
}

describe('AdminDashboard — legacy dispute compatibility (Sprint 6.3)', () => {
  it('renders real disputes from /v1/admin/disputes (no mock)', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });

    renderAdmin();
    await openDisputesTab();

    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    // R17-C: statuses are shown as localized labels, not raw enum names.
    expect(screen.getAllByText(/^(Open|مفتوح)$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('MEDIUM').length).toBeGreaterThan(0);
  });

  it('renders empty-state copy when the list is empty', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [], nextCursor: null });

    renderAdmin();
    await openDisputesTab();

    await waitFor(() =>
      expect(
        screen.getByText(/No disputes match the current filter|لا توجد نزاعات مطابقة/i),
      ).toBeInTheDocument(),
    );
  });

  it('priority filter chip triggers a /v1/admin/disputes?priority=URGENT refetch', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    const calls: string[] = [];
    mock.onGet('/v1/admin/disputes').reply((config) => {
      const params = (config.params as { priority?: string } | undefined) ?? {};
      calls.push(params.priority ?? '');
      return [200, { items: [DISPUTE], nextCursor: null }];
    });

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));

    fireEvent.click(screen.getByRole('tab', { name: 'URGENT' }));
    await waitFor(() => expect(calls.includes('URGENT')).toBe(true));
  });

  it('opens the detail drawer with the events timeline', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });
    mock.onGet('/v1/admin/disputes/dp-1').reply(200, DISPUTE_DETAIL);

    renderAdmin();
    await openDisputesTab();

    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Provider was late').closest('tr')!);

    await waitFor(() => expect(screen.getByText(/^OPENED$/)).toBeInTheDocument());
  });

  it('PATCHes /v1/admin/disputes/:id when Save is clicked', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });
    mock.onGet('/v1/admin/disputes/dp-1').reply(200, DISPUTE_DETAIL);
    let patchedBody: { priority?: string; status?: string } | null = null;
    mock.onPatch('/v1/admin/disputes/dp-1').reply((config) => {
      patchedBody = JSON.parse(config.data as string);
      return [200, { dispute: { ...DISPUTE_DETAIL, priority: 'URGENT' } }];
    });

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Provider was late').closest('tr')!);

    // FilterChips also exposes an aria-label="Priority"; the editor's
    // <select> is the only one that's actually a combobox.
    const prioritySelect = await screen.findByRole('combobox', {
      name: /^Priority|^الأولوية/i,
    });
    fireEvent.change(prioritySelect, { target: { value: 'URGENT' } });

    fireEvent.click(screen.getByRole('button', { name: /Save changes|حفظ التغييرات/i }));
    await waitFor(() => expect(patchedBody).not.toBeNull());
    expect(patchedBody?.priority).toBe('URGENT');
  });

  it('Resolve action POSTs /v1/admin/disputes/:id/resolve with the form values', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });
    mock.onGet('/v1/admin/disputes/dp-1').reply(200, DISPUTE_DETAIL);
    let resolveBody: { status?: string; resolution?: string } | null = null;
    mock.onPost('/v1/admin/disputes/dp-1/resolve').reply((config) => {
      resolveBody = JSON.parse(config.data as string);
      return [200, { dispute: RESOLVED_DISPUTE_DETAIL }];
    });

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Provider was late').closest('tr')!);

    const resolutionField = await screen.findByLabelText(/^Resolution|^النص/i);
    fireEvent.change(resolutionField, { target: { value: 'full refund' } });

    fireEvent.click(screen.getByRole('button', { name: /^Record decision|^تسجيل القرار/i }));
    await waitFor(() => expect(resolveBody).not.toBeNull());
    expect(resolveBody?.resolution).toBe('full refund');
    expect(resolveBody?.status).toBe('RESOLVED_REFUND');
  });

  it('R17-C: labels decision outcomes as intent, never as an executed refund', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });
    mock.onGet('/v1/admin/disputes/dp-1').reply(200, DISPUTE_DETAIL);

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Provider was late').closest('tr')!);
    await screen.findByLabelText(/^Resolution|^النص/i);

    const dom = document.body.textContent ?? '';
    // The stored enum names never reach the admin as text.
    expect(dom).not.toMatch(/RESOLVED_REFUND|RESOLVED_PARTIAL|RESOLVED_DENIED/);
    expect(
      screen.getAllByText(/refund intent \(not executed\)|نيّة استرداد \(لم يُنفَّذ\)/).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /does not refund, pay or move any money|لا ينفّذ أي استرداد أو دفع أو تحويل مالي/,
      ),
    ).toBeInTheDocument();
  });

  it('R17-C: a 409 from a concurrent admin is shown as a conflict and the dispute is re-read', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });
    let detailReads = 0;
    mock.onGet('/v1/admin/disputes/dp-1').reply(() => {
      detailReads += 1;
      return [200, detailReads === 1 ? DISPUTE_DETAIL : RESOLVED_DISPUTE_DETAIL];
    });
    mock.onPost('/v1/admin/disputes/dp-1/resolve').reply(409, {
      error: { code: 'CONFLICT', message: 'Dispute is not in a resolvable state.' },
    });

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Provider was late').closest('tr')!);
    const field = await screen.findByLabelText(/^Resolution|^النص/i);
    fireEvent.change(field, { target: { value: 'my decision' } });
    fireEvent.click(screen.getByRole('button', { name: /^Record decision|^تسجيل القرار/i }));

    // The authoritative read-back shows the other admin's terminal decision.
    await waitFor(() => expect(detailReads).toBeGreaterThan(1));
    await waitFor(() =>
      expect(screen.getByText(/terminal state|نهائية ولا يمكن تعديله/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Saved|تم الحفظ/)).toBeNull();
    // The explanation survives the read-back that made the dispute terminal.
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Another admin changed this dispute first|غيّر مسؤول آخر/,
    );
  });

  it('shows terminal-state copy and hides the editors for resolved disputes', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock
      .onGet('/v1/admin/disputes')
      .reply(200, { items: [{ ...DISPUTE, status: 'RESOLVED_REFUND' }], nextCursor: null });
    mock.onGet('/v1/admin/disputes/dp-1').reply(200, RESOLVED_DISPUTE_DETAIL);

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Provider was late').closest('tr')!);

    await waitFor(() =>
      expect(screen.getByText(/terminal state|نهائية ولا يمكن تعديله/i)).toBeInTheDocument(),
    );
    // Save button must be absent.
    expect(screen.queryByRole('button', { name: /Save changes|حفظ التغييرات/i })).toBeNull();
  });

  it('list response never carries Prisma / SQL / secrets in the DOM', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/disputes').reply(200, { items: [DISPUTE], nextCursor: null });

    renderAdmin();
    await openDisputesTab();
    await waitFor(() => expect(screen.getByText('Provider was late')).toBeInTheDocument());
    const dom = document.body.textContent ?? '';
    expect(dom).not.toContain('passwordHash');
    expect(dom).not.toContain('PrismaClient');
  });
});
