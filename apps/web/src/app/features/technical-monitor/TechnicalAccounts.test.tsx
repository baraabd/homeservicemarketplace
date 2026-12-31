import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter } from 'react-router';
import type { TechnicalAccountSummary } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { technicalKeys } from '../../../lib/technical/technical-api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { TechnicalAccounts } from './TechnicalAccounts';

const viewer = {
  id: 'operator',
  status: 'ACTIVE',
  roles: ['admin'],
  isPrimaryAdmin: true as boolean | undefined,
};
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: viewer }) }));

const ACCOUNTS = '/v1/technical/accounts';
const PASSWORD = 'Synthetic-password-2026!';
const RAW_FAILURE = 'private-server-detail /restricted/storage token=do-not-display';
const account: TechnicalAccountSummary = {
  id: 'technical-member',
  displayName: 'Technical Responder',
  email: 'responder@example.test',
  active: true,
  createdAt: '2026-12-12T05:00:00Z',
};

let client: QueryClient;
let mock: MockAdapter;
let items: TechnicalAccountSummary[];

beforeEach(() => {
  viewer.isPrimaryAdmin = true;
  viewer.roles = ['admin'];
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mock = new MockAdapter(api);
  items = [{ ...account }];
  mock.onGet(ACCOUNTS).reply(() => [200, { items }]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  mock.restore();
  client.clear();
});

function show(lang: 'en' | 'ar' = 'en', embedded = false) {
  window.localStorage.setItem('hsm.lang', lang);
  return render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter>
          <TechnicalAccounts embedded={embedded} />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

function fillCreationForm(lang: 'en' | 'ar' = 'en') {
  const ar = lang === 'ar';
  fireEvent.click(screen.getByRole('button', { name: ar ? 'إضافة عضو' : 'Add team member' }));
  fireEvent.change(screen.getByLabelText(ar ? 'الاسم الأول' : 'First name'), {
    target: { value: '  New  ' },
  });
  fireEvent.change(screen.getByLabelText(ar ? 'اسم العائلة' : 'Last name'), {
    target: { value: '  Responder  ' },
  });
  fireEvent.change(screen.getByLabelText(ar ? 'البريد الإلكتروني' : 'Email'), {
    target: { value: 'new-responder@example.test' },
  });
  fireEvent.change(
    screen.getByLabelText(
      ar ? 'كلمة مرور جديدة (12 حرفًا على الأقل)' : 'New password (at least 12 characters)',
    ),
    { target: { value: PASSWORD } },
  );
}

async function expectMutationCredentialsReleased() {
  // An observer reset alone is insufficient if the cache retains variables or an Axios config.
  await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));
  expect(JSON.stringify(client.getQueryData(technicalKeys.accounts))).not.toContain(PASSWORD);
  expect(document.body.textContent).not.toContain(PASSWORD);
  expect(document.body.textContent).not.toContain(RAW_FAILURE);
}

describe('administrator technical team accounts', () => {
  it.each([false, undefined])(
    'denies the direct link without loading team data when primary is %s',
    (primary) => {
      viewer.isPrimaryAdmin = primary;
      show('ar');
      expect(screen.getByRole('alert')).toHaveTextContent('للمسؤول الرئيسي فقط');
      expect(screen.queryByRole('button')).toBeNull();
      expect(mock.history.get).toHaveLength(0);
    },
  );

  it('omits the team editor from a secondary administrator’s technical incident monitor', () => {
    viewer.roles = ['admin', 'technical'];
    viewer.isPrimaryAdmin = false;
    const page = show('en', true);
    expect(page.container).toBeEmptyDOMElement();
    expect(mock.history.get).toHaveLength(0);
  });

  it('copies only the dedicated sign-in URL even while entering account credentials', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    show();
    await screen.findByText(account.displayName);
    fillCreationForm();
    fireEvent.click(screen.getByRole('button', { name: 'Copy sign-in link' }));
    expect(await screen.findByText('Link copied.')).toBeVisible();
    expect(writeText.mock.calls).toEqual([[`${window.location.origin}/technical/login`]]);
    expect(mock.history.post).toHaveLength(0);
  });

  it('keeps the portal address selectable if the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    show('ar');
    await screen.findByText(account.displayName);
    fireEvent.click(screen.getByRole('button', { name: 'نسخ رابط الدخول' }));
    expect(await screen.findByRole('status')).toHaveTextContent('حدّد الرابط وانسخه يدويًا.');
    expect(screen.getByText(`${window.location.origin}/technical/login`)).toBeVisible();
  });

  it.each(['en', 'ar'] as const)(
    '%s: creates a dedicated account, refreshes the list and clears password state',
    async (lang) => {
      const ar = lang === 'ar';
      const created = {
        ...account,
        id: 'new-member',
        displayName: 'New Responder',
        email: 'new-responder@example.test',
      };
      mock.onPost(ACCOUNTS).reply(() => {
        items = [...items, created];
        return [201, created];
      });
      client.setQueryData(['admin', 'users', 'list', {}], { items: [] });
      client.setQueryData(['admin', 'roles'], []);
      show(lang);
      await screen.findByText(account.displayName);
      expect(
        screen.getByRole('link', { name: /إدارة الدور التقني|Manage technical access/ }),
      ).toHaveAttribute('href', '/admin/users?role=admin');
      expect(screen.getByRole('link', { name: /technical\/login/ })).toHaveAttribute(
        'href',
        '/technical/login',
      );
      fillCreationForm(lang);
      const passwordLabel = ar
        ? 'كلمة مرور جديدة (12 حرفًا على الأقل)'
        : 'New password (at least 12 characters)';
      expect(screen.getByLabelText(passwordLabel)).toHaveAttribute('type', 'password');
      fireEvent.click(
        screen.getByRole('button', {
          name: ar ? 'إنشاء حساب تقني' : 'Create technical account',
        }),
      );

      await screen.findByText(
        ar
          ? 'أُنشئ الحساب التقني. يمكنه الدخول من بوابة الفريق التقني.'
          : 'Technical account created. It can sign in through the team portal.',
      );
      expect(mock.history.post).toHaveLength(1);
      expect(JSON.parse(mock.history.post[0].data)).toEqual({
        email: 'new-responder@example.test',
        password: PASSWORD,
        firstName: 'New',
        lastName: 'Responder',
      });
      expect(screen.getByText('New Responder')).toBeVisible();
      expect(client.getQueryState(['admin', 'users', 'list', {}])?.isInvalidated).toBe(true);
      expect(client.getQueryState(['admin', 'roles'])?.isInvalidated).toBe(true);
      expect(mock.history.get.filter((request) => request.url === ACCOUNTS)).toHaveLength(2);
      expect(screen.queryByLabelText(passwordLabel)).toBeNull();
      await expectMutationCredentialsReleased();

      fireEvent.click(screen.getByRole('button', { name: ar ? 'إضافة عضو' : 'Add team member' }));
      expect(screen.getByLabelText(passwordLabel)).toHaveValue('');
      expect(screen.getByLabelText(ar ? 'البريد الإلكتروني' : 'Email')).toHaveValue('');
    },
  );

  it.each([
    [409, 'This email belongs to an existing account. Use a dedicated team email.'],
    [400, 'Check both names, the email address and the password (12–128 characters).'],
    [403, 'You do not have permission to create technical accounts.'],
    [429, 'The creation limit has been reached. Wait before trying again.'],
    [503, 'Could not confirm account creation. Refresh the team list before trying again.'],
  ])(
    'handles creation failure %i without exposing server details or retaining mutation credentials',
    async (status, notice) => {
      mock.onPost(ACCOUNTS).reply(status, { message: RAW_FAILURE, password: PASSWORD });
      show();
      await screen.findByText(account.displayName);
      fillCreationForm();
      fireEvent.click(screen.getByRole('button', { name: 'Create technical account' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(notice);
      expect(screen.getByLabelText('New password (at least 12 characters)')).toHaveValue('');
      expect(screen.getByRole('button', { name: 'Create technical account' })).toBeEnabled();
      expect(screen.getByLabelText('Email')).toHaveValue('new-responder@example.test');
      expect(screen.getByLabelText('New password (at least 12 characters)')).toHaveAttribute(
        'type',
        'password',
      );
      expect(screen.queryByText(/Technical account created/)).toBeNull();
      expect(mock.history.get).toHaveLength(1);
      await expectMutationCredentialsReleased();
    },
  );

  it.each([400, 409])(
    'distinguishes a role configuration conflict from a duplicate email (%i)',
    async (status) => {
      mock
        .onPost(ACCOUNTS)
        .reply(status, { error: { code: 'TECHNICAL_ROLE_UNAVAILABLE', message: RAW_FAILURE } });
      show('ar');
      await screen.findByText(account.displayName);
      fillCreationForm('ar');
      fireEvent.click(screen.getByRole('button', { name: 'إنشاء حساب تقني' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('تعذر استخدام الدور التقني');
      expect(screen.getByLabelText('البريد الإلكتروني')).toHaveAttribute('aria-invalid', 'false');
      await expectMutationCredentialsReleased();
    },
  );

  it.each([
    ['First name', '    '],
    ['Last name', '  '],
    ['Email', 'team@local'],
    ['New password (at least 12 characters)', ' '.repeat(12)],
    ['New password (at least 12 characters)', '🌻'.repeat(6)],
  ])('focuses invalid %s and prevents a rejected request', async (name, value) => {
    show();
    await screen.findByText(account.displayName);
    fillCreationForm();
    const field = screen.getByLabelText(name);
    fireEvent.change(field, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Create technical account' }));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(mock.history.post).toHaveLength(0);
  });

  it('removes stale staff data and provisioning controls once access is withdrawn', async () => {
    mock.resetHandlers();
    mock.onGet(ACCOUNTS).reply(403, { error: { code: 'FORBIDDEN' } });
    client.setQueryData(technicalKeys.accounts, [account], { updatedAt: 1 });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You cannot manage technical accounts.',
    );
    expect(screen.queryByText(account.displayName)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add team member' })).toBeNull();
  });

  it('sends explicit deactivate and reactivate intents and reflects the refreshed account', async () => {
    mock.onPatch(`${ACCOUNTS}/${account.id}`).reply((request) => {
      const { active } = JSON.parse(request.data) as { active: boolean };
      items = [{ ...account, active }];
      return [200, items[0]];
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByText('Inactive')).toBeVisible();
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({ active: false });
    expect(screen.getByRole('status')).toHaveTextContent('deactivation revoke existing sessions');
    await expectMutationCredentialsReleased();

    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    expect(await screen.findByText('Active')).toBeVisible();
    expect(mock.history.patch).toHaveLength(2);
    expect(JSON.parse(mock.history.patch[1].data)).toEqual({ active: true });
    expect(screen.getByRole('button', { name: 'Deactivate' })).toBeEnabled();
    await expectMutationCredentialsReleased();
  });

  it('resets the password field immediately, sends only the password intent and releases cached secrets', async () => {
    let finish!: () => void;
    const response = new Promise<[number, TechnicalAccountSummary]>((resolve) => {
      finish = () => resolve([200, account]);
    });
    mock.onPatch(`${ACCOUNTS}/${account.id}`).reply(() => response);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Change password' }));
    const password = screen.getByLabelText('New password');
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.change(password, { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));

    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({ password: PASSWORD });
    expect(password).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save password' })).toBeDisabled();
    finish();
    await screen.findByText(
      'Account updated. Password changes and deactivation revoke existing sessions.',
    );
    expect(screen.queryByLabelText('New password')).toBeNull();
    await expectMutationCredentialsReleased();

    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByLabelText('New password')).toHaveValue('');
    expect(screen.getByText('Active')).toBeVisible();
  });

  it('keeps the existing account state and hides raw details after a refused password update', async () => {
    mock.onPatch(`${ACCOUNTS}/${account.id}`).reply(503, {
      message: RAW_FAILURE,
      password: PASSWORD,
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Change password' }));
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Account update failed. Please retry.',
    );
    expect(screen.getByLabelText('New password')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save password' })).toBeEnabled();
    expect(screen.getByText('Active')).toBeVisible();
    expect(screen.queryByText(/Account updated/)).toBeNull();
    await expectMutationCredentialsReleased();
  });

  it('reports list failure without fabricating an empty team and allows a successful retry', async () => {
    mock.resetHandlers();
    mock.onGet(ACCOUNTS).replyOnce(503, { message: RAW_FAILURE });
    mock.onGet(ACCOUNTS).reply(() => [200, { items }]);
    show('ar');
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذر تحميل حسابات الفريق.');
    expect(screen.queryByText('لم يُضف أي حساب تقني بعد.')).toBeNull();
    expect(document.body.textContent).not.toContain(RAW_FAILURE);
    fireEvent.click(screen.getByRole('button', { name: 'أعد المحاولة' }));
    expect(await screen.findByText(account.displayName)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
