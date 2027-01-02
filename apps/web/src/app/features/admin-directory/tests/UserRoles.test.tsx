import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { AdminUserSummary } from '@homeservicemarketplace/contracts';
import { api } from '../../../../lib/api';
import { UsersSection } from '../components/UsersSection';

const viewer = {
  id: 'operator',
  roles: ['admin'],
  status: 'ACTIVE',
  isPrimaryAdmin: true as boolean | undefined,
};
vi.mock('../../../../lib/auth-provider', () => ({ useAuth: () => ({ user: viewer }) }));

let mock: MockAdapter;
let target: AdminUserSummary;
const path = '/v1/admin/users/target';

beforeEach(() => {
  viewer.id = 'operator';
  viewer.roles = ['admin'];
  viewer.isPrimaryAdmin = true;
  target = {
    id: 'target',
    firstName: 'Lina',
    lastName: 'Ahmad',
    email: 'lina@example.com',
    emailVerifiedAt: '2026-01-02T00:00:00Z',
    mfaEnabled: false,
    roles: ['customer', 'admin'],
    roleChanges: [{ role: 'technical', action: 'grant' }],
    status: 'ACTIVE',
    isActive: true,
    adminAccessRequestStatus: 'APPROVED',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  };
  mock = new MockAdapter(api);
  mock.onGet('/v1/admin/roles').reply(200, { items: [{ id: 'r-technical', name: 'technical' }] });
  mock.onGet('/v1/admin/users').reply(() => [200, { items: [target], nextCursor: null }]);
  mock.onGet(path).reply(() => [200, target]);
});
afterEach(() => mock.restore());

async function openDrawer(lang: 'en' | 'ar' = 'en', expectRoles = true) {
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <UsersSection lang={lang} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const team = screen.queryByRole('link', { name: /Technical team accounts|حسابات الفريق التقني/ });
  if (viewer.isPrimaryAdmin && viewer.roles.includes('admin'))
    expect(team).toHaveAttribute('href', '/admin/settings/technical-team');
  else expect(team).toBeNull();
  fireEvent.click(
    await screen.findByRole('button', {
      name: /(?:Manage roles|View roles|إدارة الأدوار|عرض الأدوار) · Lina Ahmad/,
    }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  if (expectRoles) await dialog.findByRole('heading', { name: /Account roles|أدوار الحساب/ });
  return dialog;
}

it('confirms one Arabic change, sends its snapshot once and reads back the new role', async () => {
  mock.onPatch(`${path}/roles`).reply(() => {
    target = {
      ...target,
      roles: [...target.roles, 'technical'],
      roleChanges: [{ role: 'technical', action: 'revoke' }],
    };
    return [200, { user: target }];
  });
  const dialog = await openDrawer('ar');
  const begin = () => fireEvent.click(dialog.getByRole('button', { name: 'إضافة دور تقني' }));
  begin();
  expect(dialog.getByText(/ستُنهى جميع جلسات/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'إلغاء' }));
  expect(mock.history.patch).toHaveLength(0);
  begin();
  fireEvent.click(dialog.getByRole('button', { name: 'تأكيد التغيير' }));
  await dialog.findByText(/تم تحديث الأدوار/);
  expect(mock.history.patch).toHaveLength(1);
  expect(JSON.parse(mock.history.patch[0].data)).toEqual({
    role: 'technical',
    action: 'grant',
    expectedRoles: ['customer', 'admin'],
  });
  expect(dialog.getByRole('button', { name: 'إزالة دور تقني' })).toBeEnabled();
  expect(dialog.getByText('تقني')).toBeInTheDocument();
  expect(mock.history.get.filter((call) => call.url === '/v1/admin/users')).toHaveLength(2);
});

it.each([403, 409])(
  'refreshes current roles on %s and never prints server copy',
  async (status) => {
    target = {
      ...target,
      roles: ['customer', 'provider'],
      roleChanges: [{ role: 'provider', action: 'revoke' }],
    };
    mock.onPatch(`${path}/roles`).reply(() => {
      target = { ...target, roles: ['customer'], roleChanges: [] };
      return [status, { error: { message: 'untrusted server detail' } }];
    });
    const dialog = await openDrawer();
    fireEvent.click(dialog.getByRole('button', { name: 'Remove Provider role' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm change' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      status === 403 ? /permission/ : /latest roles/,
    );
    expect(dialog.queryByText(/untrusted/)).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Remove Provider role' })).toBeNull();
    expect(mock.history.patch).toHaveLength(1);
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({
      role: 'provider',
      action: 'revoke',
      expectedRoles: ['customer', 'provider'],
    });
  },
);

it.each(['self', 'non-admin', 'read-only'])('does not expose mutations for %s', async (mode) => {
  if (mode === 'self') viewer.id = target.id;
  if (mode === 'non-admin') viewer.roles = ['customer'];
  if (mode === 'read-only') target.roleChanges = undefined;
  const dialog = await openDrawer();
  expect(dialog.queryByRole('button', { name: /Add |Remove |Review / })).toBeNull();
  expect(mock.history.patch).toHaveLength(0);
});

it.each([false, undefined])(
  'ignores stale suggested changes and pending requests when primary is %s',
  async (primary) => {
    viewer.isPrimaryAdmin = primary;
    viewer.roles = ['admin', 'technical'];
    target = {
      ...target,
      roles: ['customer', 'provider'],
      roleChanges: [
        { role: 'provider', action: 'revoke' },
        { role: 'admin', action: 'grant' },
      ],
      adminAccessRequestStatus: 'PENDING',
      pendingAdminAccessRequestId: 'stale',
    };
    const dialog = await openDrawer('ar');
    expect(dialog.getByText(/الأدوار للعرض فقط/)).toBeVisible();
    expect(
      dialog.queryByRole('button', { name: /إضافة دور|إزالة دور|مراجعة طلب الإدارة/ }),
    ).toBeNull();
    expect(dialog.getByRole('button', { name: 'تعليق' })).toBeEnabled();
    expect(mock.history.get.some((call) => call.url?.includes('/access-requests/'))).toBe(false);
    expect(mock.history.patch).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  },
);

it('protects the primary administrator from role edits and suspension', async () => {
  viewer.isPrimaryAdmin = false;
  target.isPrimaryAdmin = true;
  const dialog = await openDrawer();
  expect(dialog.getByText('Primary administrator')).toBeVisible();
  expect(dialog.getByText('Multi-factor authentication at sign-in')).toBeVisible();
  expect(dialog.queryByRole('link', { name: 'Manage passkeys' })).toBeNull();
  expect(dialog.getByText(/primary administrator is protected/)).toBeVisible();
  expect(dialog.queryByRole('button', { name: /Suspend|Activate|Add |Remove / })).toBeNull();
});

it('separates the owner’s decision passkeys from the sign-in MFA flag', async () => {
  viewer.id = target.id;
  target.isPrimaryAdmin = true;
  const dialog = await openDrawer('ar');
  expect(dialog.getByText('المصادقة متعددة العوامل عند تسجيل الدخول')).toBeVisible();
  expect(dialog.getByRole('link', { name: 'إدارة مفاتيح المرور' })).toHaveAttribute(
    'href',
    '/admin/team#owner-passkeys',
  );
});

it('never offers an administrator grant outside a pending review', async () => {
  target.roles = ['customer'];
  target.roleChanges = [{ role: 'admin', action: 'grant' }];
  const dialog = await openDrawer();
  expect(
    dialog.queryByRole('button', { name: /Administrator role|Review administrator request/ }),
  ).toBeNull();
  expect(dialog.getByText(/request it from the admin page/)).toBeVisible();
});

it('keeps dedicated technician credentials and status controls out of secondary admin reach', async () => {
  viewer.isPrimaryAdmin = false;
  target.roles = ['technical'];
  const dialog = await openDrawer();
  expect(dialog.queryByRole('button', { name: /Suspend|Activate|Add |Remove / })).toBeNull();
  expect(dialog.queryByRole('link', { name: 'Manage technical accounts' })).toBeNull();
});

it('links dedicated staff to technical settings without a generic account restore', async () => {
  target = {
    ...target,
    roles: ['technical'],
    roleChanges: [],
    emailVerifiedAt: null,
    status: 'SUSPENDED',
    isActive: false,
  };
  const dialog = await openDrawer();
  expect(dialog.getByText(/separate account with a verified contact/)).toBeVisible();
  expect(dialog.getByRole('link', { name: 'Manage technical accounts' })).toHaveAttribute(
    'href',
    '/admin/settings/technical-team',
  );
  expect(dialog.queryByRole('button', { name: 'Activate' })).toBeNull();
});

it.each([true, false])(
  'requires review of the matching pending admin request (match = %s)',
  async (matches) => {
    target = {
      ...target,
      roles: ['customer'],
      roleChanges: [],
      adminAccessRequestStatus: 'PENDING',
      pendingAdminAccessRequestId: 'req-1',
    };
    const review = '/v1/admin/access-requests/req-1';
    mock.onGet(review).reply(200, {
      id: 'req-1',
      status: 'PENDING',
      justification: 'Team supervisor',
      applicant: {
        id: matches ? target.id : 'another-user',
        accountStatus: 'ACTIVE',
        roles: target.roles,
      },
    });
    mock.onPost(`${review}/approve`).reply(() => {
      target = {
        ...target,
        roles: ['customer', 'admin'],
        adminAccessRequestStatus: 'APPROVED',
        pendingAdminAccessRequestId: undefined,
      };
      return [200, { request: { status: 'APPROVED' } }];
    });
    const dialog = await openDrawer();
    fireEvent.click(dialog.getByRole('button', { name: 'Review administrator request' }));
    if (matches) {
      await dialog.findByText('Team supervisor');
      expect(mock.history.post).toHaveLength(0);
      expect(dialog.getByRole('button', { name: 'Confirm decision' })).toBeDisabled();
      fireEvent.click(dialog.getByRole('radio', { name: 'Approve administrator access' }));
      expect(dialog.getByText(/without permission to assign or remove roles/)).toBeVisible();
      expect(dialog.getByText(/All sessions/)).toBeInTheDocument();
      fireEvent.click(dialog.getByRole('button', { name: 'Confirm decision' }));
      await dialog.findByText('Administrator');
      expect(mock.history.post).toHaveLength(1);
      expect(mock.history.post[0].url).toBe(`${review}/approve`);
    } else {
      await dialog.findByRole('alert');
      expect(dialog.getByRole('button', { name: 'Confirm decision' })).toBeDisabled();
      expect(dialog.queryByText('Team supervisor')).toBeNull();
      expect(mock.history.post).toHaveLength(0);
    }
    expect(mock.history.patch).toHaveLength(0);
  },
);

it('requires a separate decision and confirmation to reject without changing roles or ending sessions', async () => {
  target = {
    ...target,
    roles: ['customer'],
    roleChanges: [],
    adminAccessRequestStatus: 'PENDING',
    pendingAdminAccessRequestId: 'req-2',
  };
  const review = '/v1/admin/access-requests/req-2';
  mock.onGet(review).reply(200, {
    id: 'req-2',
    status: 'PENDING',
    justification: 'Shift supervisor',
    applicant: { id: target.id, accountStatus: 'ACTIVE', roles: target.roles },
  });
  mock.onPost(`${review}/reject`).reply(() => {
    target = {
      ...target,
      adminAccessRequestStatus: 'REJECTED',
      pendingAdminAccessRequestId: undefined,
    };
    return [200, { request: { status: 'REJECTED' } }];
  });
  const dialog = await openDrawer('ar');
  fireEvent.click(dialog.getByRole('button', { name: 'مراجعة طلب الإدارة' }));
  fireEvent.click(await dialog.findByRole('radio', { name: 'رفض الطلب' }));
  expect(mock.history.post).toHaveLength(0);
  expect(dialog.queryByText(/ستُنهى جميع جلسات/)).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'تأكيد الرفض' }));
  await dialog.findByText(/رُفض طلب الإدارة/);
  expect(mock.history.post).toHaveLength(1);
  expect(mock.history.post[0].url).toBe(`${review}/reject`);
  expect(mock.history.patch).toHaveLength(0);
});

it.each(['ar', 'en'] as const)(
  'distinguishes an approved historical request from current roles and explains customer changes in %s',
  async (lang) => {
    const ar = lang === 'ar';
    target = {
      ...target,
      roles: ['customer', 'provider'],
      roleChanges: [{ role: 'customer', action: 'revoke' }],
    };
    mock.onPatch(`${path}/roles`).reply(() => {
      target = {
        ...target,
        roles: ['provider'],
        roleChanges: [{ role: 'customer', action: 'grant' }],
      };
      return [200, { user: target }];
    });
    const dialog = await openDrawer(lang);
    expect(screen.getByTestId('col-admin-access')).toHaveTextContent(
      ar ? 'آخر طلب لصلاحية الإدارة' : 'Latest admin access request',
    );
    expect(screen.getByTestId('badge-admin-access')).toHaveTextContent(ar ? 'مُعتمد' : 'Approved');
    expect(dialog.queryByText(ar ? 'مسؤول إدارة' : 'Administrator')).toBeNull();
    fireEvent.click(
      dialog.getByRole('button', { name: ar ? 'إزالة دور عميل' : 'Remove Customer role' }),
    );
    expect(
      dialog.getByText(
        ar
          ? /لن يتمكن المستخدم من إنشاء طلبات خدمة جديدة أو إعادة فتح طلباته/
          : /no longer be able to create or reopen/,
      ),
    ).toHaveTextContent(ar ? 'ستبقى طلباته الحالية محفوظة' : 'Existing orders will be kept');
    fireEvent.click(dialog.getByRole('button', { name: ar ? 'تأكيد التغيير' : 'Confirm change' }));
    fireEvent.click(
      await dialog.findByRole('button', { name: ar ? 'إضافة دور عميل' : 'Add Customer role' }),
    );
    expect(
      dialog.getByText(
        ar
          ? /سيتمكن المستخدم من إنشاء طلبات خدمة جديدة وإعادة فتح/
          : /create service requests and reopen eligible requests/,
      ),
    ).toBeInTheDocument();
    expect(mock.history.patch).toHaveLength(1);
  },
);

it.each(['admin', 'technical'])(
  'links an administrator directly to the selected %s account’s current day without preloading the audit log',
  async (role) => {
    target = { ...target, roles: [role] };
    const dialog = await openDrawer('ar');
    expect(dialog.getByRole('link', { name: 'عرض نشاط اليوم' })).toHaveAttribute(
      'href',
      '/admin/audit?actor=target&day=today',
    );
    expect(dialog.getByRole('heading', { name: 'أدوار الحساب' })).toHaveFocus();
    expect(mock.history.get.some((request) => request.url?.includes('/audit'))).toBe(false);
  },
);

it('keeps staff activity private from a non-admin viewer', async () => {
  viewer.roles = ['customer'];
  const dialog = await openDrawer();
  expect(dialog.queryByRole('link', { name: /activity/ })).toBeNull();
  expect(dialog.queryByRole('button', { name: /Suspend|Activate/ })).toBeNull();
});

it('separates provider sign-in security from profile review and staff actions', async () => {
  target = {
    ...target,
    phoneNumber: '+12025550124',
    phoneVerifiedAt: null,
    roles: ['provider'],
    roleChanges: [],
  };
  const dialog = await openDrawer();
  const security = within(dialog.getByRole('region', { name: 'Account security' }));
  expect(security.getByText('Verified')).toBeInTheDocument();
  expect(security.getByText('Not verified')).toBeInTheDocument();
  expect(security.getByText('+12025550124')).toHaveAttribute('dir', 'ltr');
  expect(security.getByText('Disabled')).toBeInTheDocument();
  expect(dialog.getByRole('link', { name: 'Find linked provider profile' })).toHaveAttribute(
    'href',
    '/admin/providers?userId=target',
  );
  expect(dialog.queryByRole('link', { name: /activity/ })).toBeNull();
  expect(dialog.queryByRole('button', { name: /Approve|Review profile/ })).toBeNull();
});

it('withholds account data and actions if the detail response belongs to a different person', async () => {
  mock.onGet(path).reply(200, { ...target, id: 'mismatched-id', email: 'different@example.com' });
  const dialog = await openDrawer('en', false);
  await dialog.findByRole('alert');
  expect(dialog.queryByText('different@example.com')).toBeNull();
  expect(dialog.queryByRole('link')).toBeNull();
  expect(dialog.queryByRole('button', { name: /Suspend|Activate|Add |Remove / })).toBeNull();
});

it('returns keyboard focus to the same roles button after closing the drawer', async () => {
  const dialog = await openDrawer();
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Manage roles · Lina Ahmad' })).toHaveFocus(),
  );
});
