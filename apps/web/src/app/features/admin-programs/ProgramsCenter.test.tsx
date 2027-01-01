import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { report, row, reward } from '../../../test-support/programs';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { directoryReturn } from '../../components/admin/admin-routes';
import ProgramsCenter from './ProgramsCenter';
import { programFilters } from './programs';

const actor = vi.hoisted(() => ({ id: 'admin-test', roles: ['admin'] }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: actor }) }));
const path = '/v1/admin/programs';
let mock: MockAdapter;
function open(tab = 'ambassadors', data = report, lang = 'en') {
  localStorage.setItem('hsm.lang', lang);
  mock.onGet(path).reply(200, data);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/admin/programs?tab=' + tab]}>
        <LanguageProvider>
          <ProgramsCenter />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  actor.roles = ['admin'];
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

const reason = 'Reviewed eligibility';
async function confirm() {
  const dialog = within(await screen.findByRole('dialog'));
  const button = dialog.getByRole('button', { name: 'Confirm' });
  expect(button).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Decision reason'), {
    target: { value: '   ' + reason + '  ' },
  });
  fireEvent.click(button);
}

describe('Professional program administration', () => {
  it('does not request protected data without the admin role', () => {
    actor.roles = ['provider'];
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('Administrator access required');
    expect(mock.history.get).toHaveLength(0);
  });
  it('keeps secondary admins in read-only mode on the ledger and settings', async () => {
    open('ambassadors', { ...report, canManage: false });
    expect(await screen.findByText('Ayman')).toBeVisible();
    expect(screen.queryByText('Review application')).toBeNull();
    expect(screen.queryByText('Appoint ambassador')).toBeNull();
    expect(screen.queryByText('Recheck eligibility')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Program settings' }));
    expect(await screen.findByLabelText('Free months')).toBeDisabled();
    expect(screen.getAllByRole('switch').every((s) => s.hasAttribute('disabled'))).toBe(true);
    expect(screen.queryByText('Review changes')).toBeNull();
  });
  it('drops the protected Arabic report after permission loss without leaking server messages', async () => {
    open('ambassadors', report, 'ar');
    expect(await screen.findByText('Ayman')).toBeVisible();
    mock.onGet(path).reply(403, { message: 'operator data' });
    fireEvent.click(screen.getByText('تحديث'));
    expect(await screen.findByRole('alert')).toHaveTextContent('ليس لديك صلاحية');
    expect(screen.queryByText('Ayman')).toBeNull();
    expect(screen.queryByText('operator data')).toBeNull();
  });
  it('restricts URL filters by tab and preserves directory return links', () => {
    expect(programFilters(new URLSearchParams('tab=rewards&status=ACTIVE&page=1e8'))).toMatchObject(
      { tab: 'rewards', status: undefined, page: 1 },
    );
    expect(directoryReturn('?returnTo=%2Fadmin%2Fprograms%3Ftab%3Dfounders')).toBe(
      '/admin/programs?tab=founders',
    );
  });
  it('links referral evidence to the exact booking before reward approval', async () => {
    open('rewards', {
      ...report,
      rows: [{ ...row, reward, referredName: 'Sami', bookingId: 'b-7' }],
    });
    expect(await screen.findByRole('link', { name: 'Check booking' })).toHaveAttribute(
      'href',
      '/admin/marketplace/bookings/b-7',
    );
    expect(screen.getByText('Sami')).toBeVisible();
  });
  it('resets the page when changing search and status', async () => {
    open('ambassadors&page=2', { ...report, total: 21, page: 2 });
    const input = await screen.findByLabelText('Professional or city');
    fireEvent.change(input, { target: { value: ' Ayman ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.change(await screen.findByLabelText('Filter by status'), {
      target: { value: 'PENDING' },
    });
    await waitFor(() =>
      expect(mock.history.get.at(-1)?.params).toEqual({
        tab: 'ambassadors',
        page: 1,
        q: 'Ayman',
        status: 'PENDING',
      }),
    );
  });
  it('submits one reviewed and scoped ambassador decision', async () => {
    mock.onPost(path + '/ambassadors/record-1').reply(200, { ok: true });
    open();
    fireEvent.click(await screen.findByText('Review application'));
    fireEvent.change(await screen.findByLabelText('Governorate'), { target: { value: 'حلب' } });
    fireEvent.change(screen.getByLabelText('Town or district'), { target: { value: 'الحمدانية' } });
    await confirm();
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(mock.history.post).toHaveLength(1);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      status: 'ACTIVE',
      area: 'الحمدانية',
      governorate: 'حلب',
      reason,
    });
  });
  it('chooses a verified professional from the directory before appointment', async () => {
    mock
      .onGet('/v1/admin/providers')
      .reply(200, { items: [{ id: 'p-2', displayName: 'Omar' }], nextCursor: null });
    mock.onPost(path + '/ambassadors').reply(200, { ok: true });
    open();
    fireEvent.click(await screen.findByText('Appoint ambassador'));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Search by email or name, or enter a reference code'), {
      target: { value: 'Omar' },
    });
    fireEvent.click(dialog.getByText('Search'));
    fireEvent.click(await dialog.findByText('Omar'));
    expect(mock.history.get.at(-1)?.params).toMatchObject({
      identityState: 'VERIFIED',
      country: 'SY',
      status: 'ACTIVE',
      query: 'Omar',
    });
    fireEvent.change(dialog.getByLabelText('Governorate'), { target: { value: 'حلب' } });
    fireEvent.change(dialog.getByLabelText('Town or district'), { target: { value: 'الحمدانية' } });
    await confirm();
    expect(await screen.findByText('Changes saved.')).toBeVisible();
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      providerProfileId: 'p-2',
      area: 'الحمدانية',
      governorate: 'حلب',
      reason,
    });
  });
  it('checks limits, accepts Arabic digits and sends revision with the settings', async () => {
    mock.onPut(path + '/settings').reply(409, { message: 'secret details' });
    open('settings');
    const months = await screen.findByLabelText('Free months');
    fireEvent.change(months, { target: { value: '١٣' } });
    expect(screen.getByText('Review changes')).toBeDisabled();
    fireEvent.change(months, { target: { value: '٦' } });
    fireEvent.click(screen.getByText('Review changes'));
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Refresh');
    expect(screen.getByText('Confirm')).toBeDisabled();
    expect(screen.queryByText('secret details')).toBeNull();
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      ...report.settings,
      founderMonths: 6,
      reason,
    });
  });
  it.each([
    [
      'rewards',
      'Grant reward',
      '/rewards/record-1',
      { ...row, reward },
      { status: 'GRANTED', reason },
    ],
    [
      'founders',
      'Revoke reward',
      '/rewards/record-1',
      { ...row, status: 'GRANTED', reward: { ...reward, status: 'GRANTED', kind: 'FOUNDER' } },
      { status: 'REVOKED', reason },
    ],
    [
      'referrals',
      'Reject referral',
      '/referrals/record-1',
      { ...row, status: 'QUALIFIED', referredName: 'Sami' },
      { reason },
    ],
    ['founders', 'Recheck eligibility', '/reconcile', row, { reason }],
  ] as const)(
    'confirms %s actions with an audit reason (%s)',
    async (tab, label, endpoint, item, body) => {
      mock.onPost(path + endpoint).reply(200, { ok: true });
      open(tab, { ...report, rows: [item] });
      fireEvent.click(await screen.findByText(label));
      await confirm();
      expect(await screen.findByText('Changes saved.')).toBeVisible();
      expect(JSON.parse(mock.history.post[0].data)).toEqual(body);
    },
  );
  it('keeps rejection available while preventing grants for a paused program', async () => {
    open('rewards', {
      ...report,
      settings: { ...report.settings, referralsEnabled: false },
      rows: [{ ...row, reward }],
    });
    expect(await screen.findByText('Grant reward')).toBeDisabled();
    expect(screen.getByText('Revoke reward')).toBeEnabled();
  });
});
