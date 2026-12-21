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

// Sprint 6.6 — Admin Audit Logs + Notifications wiring.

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

const AUDIT_LOG = {
  id: 'ae-1',
  actor: 'u-admin-1',
  action: 'ADMIN_PROVIDER_APPROVED',
  metadata: { providerProfileId: 'pp-1', previousStatus: 'PENDING_REVIEW', newStatus: 'ACTIVE' },
  ipAddress: null,
  userAgent: null,
  requestId: null,
  createdAt: '2026-05-02T00:00:00.000Z',
};

const NOTIFICATION = {
  id: 'n-1',
  type: 'SYSTEM',
  title: 'New dispute opened',
  body: 'Dispute dp-1 needs triage.',
  resourceType: null,
  resourceId: null,
  deepLink: '/admin/disputes/dp-1',
  metadata: null,
  readAt: null,
  createdAt: '2026-05-02T00:00:00.000Z',
};

function renderAdmin(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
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
});
afterEach(() => {
  mock.restore();
  document.cookie.split(';').forEach((c) => {
    const name = c.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
  });
});

function openAuditTab() {
  fireEvent.click(screen.getByRole('button', { name: /^Audit Logs|^سجل التدقيق/i }));
}

describe('AdminDashboard — Audit Logs (Sprint 6.6)', () => {
  it('renders real audit rows from /v1/admin/audit-logs', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/audit-logs').reply(200, { items: [AUDIT_LOG], nextCursor: null });
    mock.onGet('/v1/admin/notifications').reply(200, { items: [], nextCursor: null });

    renderAdmin();
    openAuditTab();

    await waitFor(() => expect(screen.getByText('ADMIN_PROVIDER_APPROVED')).toBeInTheDocument());
    expect(screen.getByText('u-admin-1')).toBeInTheDocument();
    // Metadata is rendered as JSON.
    expect(screen.getByText(/providerProfileId/)).toBeInTheDocument();
  });

  it('keeps the selected account and local-day bounds through paging and changes dates without a stale cursor', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    const calls: Record<string, string>[] = [];
    mock.onGet('/v1/admin/audit-logs').reply((config) => {
      const params = config.params as Record<string, string>;
      calls.push(params);
      return [
        200,
        {
          items: [
            {
              ...AUDIT_LOG,
              id: params.cursor || 'newest',
              action: 'STAFF_REQUEST',
              metadata: { method: 'GET', route: 'verification/documents/:documentId/content' },
            },
          ],
          nextCursor: params.cursor ? null : 'older',
        },
      ];
    });
    const now = new Date();
    renderAdmin('/admin/audit?actor=staff-2&day=today');
    const more = await screen.findByRole('button', { name: /Load more|تحميل المزيد/ });
    expect(
      screen.getByText(/Identity document access requested|طلب فتح وثيقة الهوية/),
    ).toBeVisible();
    const bounds = {
      actor: 'staff-2',
      from: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
      until: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString(),
    };
    expect(calls[0]).toMatchObject(bounds);
    fireEvent.click(more);
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ ...bounds, cursor: 'older' }));
    const day = screen.getByLabelText(/Local date|التاريخ المحلي/);
    fireEvent.change(day, { target: { value: '2025-03-30' } });
    await waitFor(() =>
      expect(calls.at(-1)).toMatchObject({
        actor: 'staff-2',
        from: new Date(2025, 2, 30).toISOString(),
        until: new Date(2025, 2, 31).toISOString(),
      }),
    );
    expect(calls.at(-1)).not.toHaveProperty('cursor');
    fireEvent.click(screen.getByRole('button', { name: /Clear filters|مسح الفلاتر/ }));
    await waitFor(() => expect(calls.at(-1)).toEqual({ limit: 50 }));
  });

  it('combines category, correlation and an inclusive local end date, showing current roles and entity links', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/notifications').reply(200, { items: [], nextCursor: null });
    const calls: Record<string, string>[] = [];
    mock.onGet('/v1/admin/audit-logs').reply((config) => {
      calls.push(config.params as Record<string, string>);
      return [
        200,
        {
          items: [
            {
              ...AUDIT_LOG,
              actorName: 'Ada Example',
              actorRoles: ['admin'],
              category: 'ADMINISTRATION',
              requestId: 'req-1',
            },
          ],
          nextCursor: null,
        },
      ];
    });
    renderAdmin('/admin/audit?requestId=req-1&day=2026-03-28&end=2026-03-30');
    expect(await screen.findByText('Ada Example')).toBeVisible();
    expect(screen.getByText(/Current roles|الأدوار الحالية/)).toBeVisible();
    expect(screen.getByRole('link', { name: /Provider|ملف المهني/ })).toHaveAttribute(
      'href',
      '/admin/providers/pp-1',
    );
    fireEvent.click(screen.getByRole('button', { name: /Administration|^الإدارة$/ }));
    await waitFor(() =>
      expect(calls.at(-1)).toMatchObject({
        requestId: 'req-1',
        category: 'ADMINISTRATION',
        from: new Date(2026, 2, 28).toISOString(),
        until: new Date(2026, 2, 31).toISOString(),
      }),
    );
  });

  it('action filter triggers a new /v1/admin/audit-logs request', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/notifications').reply(200, { items: [], nextCursor: null });
    const calls: string[] = [];
    mock.onGet('/v1/admin/audit-logs').reply((config) => {
      const params = (config.params as { action?: string } | undefined) ?? {};
      calls.push(params.action ?? '');
      return [200, { items: [AUDIT_LOG], nextCursor: null }];
    });

    renderAdmin();
    openAuditTab();
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));

    const select = screen.getByLabelText(/^Action|^الإجراء/i);
    fireEvent.change(select, { target: { value: 'ADMIN_PROVIDER_APPROVED' } });
    await waitFor(() => expect(calls.includes('ADMIN_PROVIDER_APPROVED')).toBe(true));
  });

  it('actor search submits with the entered userId', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/notifications').reply(200, { items: [], nextCursor: null });
    const calls: string[] = [];
    mock.onGet('/v1/admin/audit-logs').reply((config) => {
      const params = (config.params as { actor?: string } | undefined) ?? {};
      calls.push(params.actor ?? '');
      return [200, { items: [AUDIT_LOG], nextCursor: null }];
    });

    renderAdmin();
    openAuditTab();
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));

    const input = screen.getByLabelText(/Filter by actor user id|تصفية حسب معرّف المستخدم/i);
    fireEvent.change(input, { target: { value: 'u-admin-1' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(calls.includes('u-admin-1')).toBe(true));
  });

  it('audit DOM does not contain redacted secret strings (server redacts before send)', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/notifications').reply(200, { items: [], nextCursor: null });
    // The server will have redacted these to '<redacted>' but we
    // assert the literal secret values never appear in the DOM.
    mock.onGet('/v1/admin/audit-logs').reply(200, {
      items: [
        {
          ...AUDIT_LOG,
          metadata: { previousValue: { JWT_SECRET: '<redacted>' }, ok: 'visible' },
        },
      ],
      nextCursor: null,
    });

    renderAdmin();
    openAuditTab();
    await waitFor(() => expect(screen.getByText(/visible/)).toBeInTheDocument());
    const dom = document.body.textContent ?? '';
    expect(dom).not.toContain('passwordHash');
    expect(dom).not.toContain('plaintext-token-here');
  });
});

describe('AdminDashboard — Notifications bell (Sprint 6.6)', () => {
  // R17-B (B-9): the badge is the server's count for the admin experience —
  // more than a 50-row page could ever show — not the length of a list.
  it('renders the server unread count, beyond one page, capped only for display', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/audit-logs').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/admin/notifications').reply(200, { items: [NOTIFICATION], nextCursor: null });
    let countParams: unknown;
    mock.onGet('/v1/me/notifications/unread-count').reply((config) => {
      countParams = config.params;
      return [200, { count: 130 }];
    });

    renderAdmin();

    await waitFor(() => expect(screen.getByText('99+')).toBeInTheDocument());
    expect(countParams).toEqual({ experience: 'admin' });
  });

  it('mark-read button POSTs /v1/admin/notifications/:id/read', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/audit-logs').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/admin/notifications').reply(200, { items: [NOTIFICATION], nextCursor: null });
    let posted: string | null = null;
    mock.onPost(/\/v1\/admin\/notifications\/.+\/read/).reply((config) => {
      posted = config.url ?? null;
      return [200, { notification: { ...NOTIFICATION, readAt: '2026-05-02T01:00:00.000Z' } }];
    });

    renderAdmin();

    const bell = await screen.findByRole('button', {
      name: /Admin notifications|إشعارات الإدارة/i,
    });
    fireEvent.click(bell);

    const markBtn = await screen.findByRole('button', { name: /Mark read|تم القراءة/i });
    fireEvent.click(markBtn);

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toContain('/v1/admin/notifications/n-1/read');
  });
});

describe('AdminDashboard — Audit Logs paging (R17-D)', () => {
  it('pages past the first 50 events with the server cursor', async () => {
    mock.onGet('/v1/auth/session').reply(200, ADMIN_ME);
    mock.onGet('/v1/admin/notifications').reply(200, { items: [], nextCursor: null });
    mock.onGet('/v1/me/notifications/unread-count').reply(200, { count: 0 });
    const cursors: Array<string | undefined> = [];
    mock.onGet('/v1/admin/audit-logs').reply((config) => {
      const cursor = (config.params as { cursor?: string } | undefined)?.cursor;
      cursors.push(cursor);
      return cursor === 'ae-1'
        ? [
            200,
            {
              items: [{ ...AUDIT_LOG, id: 'ae-older', action: 'ADMIN_SETTING_UPDATED' }],
              nextCursor: null,
            },
          ]
        : [200, { items: [AUDIT_LOG], nextCursor: 'ae-1' }];
    });

    renderAdmin();
    openAuditTab();

    const more = await screen.findByRole('button', { name: /Load more|تحميل المزيد/ });
    fireEvent.click(more);
    await waitFor(() => expect(cursors).toContain('ae-1'));
    expect(await screen.findByText(/End of the log|نهاية السجل/)).toBeInTheDocument();
    expect(screen.getByText('ADMIN_PROVIDER_APPROVED')).toBeInTheDocument();
    expect(screen.getByText('ADMIN_SETTING_UPDATED')).toBeInTheDocument();
  });
});
