import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { directoryReturn } from '../../components/admin/admin-routes';
import { annualKeys, type Proof } from './annual-plans.api';
import { PaymentReview } from './PaymentReview';
import { AdminPlanBuilderScreen } from './AdminPlanBuilderScreen';

vi.mock('../../../lib/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'admin-1', roles: ['admin'] } }),
}));

const proof: Proof = {
  id: 'payment-1',
  providerName: 'Hala',
  providerCity: 'Aleppo',
  providerHeadline: 'Cleaning',
  providerEmail: 'test@example.test',
  providerPhone: '+963000000000',
  providerProfileId: 'profile-1',
  providerVerified: true,
  providerCompletedJobs: 18,
  providerRating: 4.7,
  countryCode: 'SY',
  methodNameEn: 'Syriatel Cash',
  methodNameAr: 'سيرياتل كاش',
  planCode: 'pro',
  planVersion: 4,
  amountSyp: 1_000_000,
  transactionRef: 'TX-147',
  status: 'pending_review',
  adminNote: null,
  createdAt: '2026-12-01T10:00:00Z',
  reviewedAt: null,
  recipient: 'Official account',
  settlementRecorded: false,
  canApprove: false,
};
const request = '/v1/admin/annual-plans/payments/' + proof.id;
let mock: MockAdapter;
let client: QueryClient;
beforeEach(() => {
  localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
  mock.onGet(request + '/receipt').reply(200, new Blob(['sample'], { type: 'image/png' }));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:private');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  client = new QueryClient();
});
afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  client.clear();
  mock.restore();
  vi.restoreAllMocks();
});

function mount(item: Proof = proof) {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <PaymentReview userId="admin-1" proofs={[item]} plans={[]} pendingTotal={60} />
        </LanguageProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

async function inspect(item: Proof = proof) {
  mount(item);
  fireEvent.click(screen.getByRole('button', { name: 'Inspect receipt' }));
  fireEvent.load(await screen.findByAltText('Syriatel Cash transfer receipt'));
}

describe('Plan purchases in Finance', () => {
  const manual: Proof = {
    ...proof,
    methodId: 'shamcash',
    methodNameEn: 'ShamCash',
    methodNameAr: 'شام كاش',
    manualApproval: true,
    manualReview: true,
  };

  it.each([false, true])(
    'prevents settlement and approval of a foreign receipt on a hosted API, even if settled=%s',
    async (settlementRecorded) => {
      vi.stubEnv('VITE_API_URL', 'https://api.bamrak.com');
      await inspect({ ...proof, countryCode: 'SA', settlementRecorded, canApprove: true });
      expect(screen.getByText(/outside the Syrian market/)).toBeVisible();
      expect(
        screen.queryByRole('button', {
          name: /Approve payment|Record received transfer|Read numbers/,
        }),
      ).toBeNull();
      expect(screen.getByRole('checkbox', { name: /Reject this receipt/ })).toBeEnabled();
      expect(mock.history.post).toHaveLength(0);
    },
  );

  it.each([false, true])(
    'limits old receipts without SYP to inspected rejection, even if settled=%s',
    async (settlementRecorded) => {
      mock.onPost(request + '/decision').reply(200, { status: 'rejected' });
      await inspect({ ...proof, amountSyp: null, settlementRecorded, canApprove: true });
      expect(screen.getByText(/no verified SYP amount/)).toBeVisible();
      expect(
        screen.queryByRole('button', {
          name: /Approve payment|Record received transfer|Read numbers/,
        }),
      ).toBeNull();
      expect(screen.queryByLabelText('Amount received in SYP')).toBeNull();
      fireEvent.click(screen.getByRole('checkbox', { name: /Reject this receipt/ }));
      fireEvent.change(screen.getByLabelText('Reason shown to the provider'), {
        target: { value: 'Contact support before paying again' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
      await screen.findByText('Review action recorded.');
      expect(mock.history.post.map((req) => req.url)).toEqual([request + '/decision']);
      expect(JSON.parse(mock.history.post[0].data)).toEqual({
        decision: 'reject',
        adminNote: 'Contact support before paying again',
      });
    },
  );

  it('requires an exact company statement match and explicit confirmation before submitting the statement for independent approval', async () => {
    mock.onPost(request + '/settlement').reply(201, { settlementRecorded: true });
    mount(manual);
    expect(screen.getByText('Providers awaiting activation')).toHaveTextContent('60');
    fireEvent.click(screen.getByRole('button', { name: 'Inspect receipt' }));
    const verify = screen.getByRole('checkbox', { name: /I matched the receipt/ });
    expect(verify).toBeDisabled();
    fireEvent.load(await screen.findByAltText('ShamCash transfer receipt'));
    expect(screen.queryByText('Read numbers from receipt')).toBeNull();
    expect(screen.queryByLabelText(/Last covered day/)).toBeNull();
    expect(screen.queryByLabelText(/Note to provider/)).toBeNull();
    const settle = screen.getByRole('button', {
      name: 'Record received transfer',
    });
    const amount = screen.getByLabelText('Amount received in SYP');
    const time = screen.getByLabelText(/Payment date and time/);
    const ref = screen.getByLabelText('Incoming transfer reference');
    fireEvent.change(ref, { target: { value: 'TX-147' } });
    fireEvent.change(amount, { target: { value: '999999' } });
    fireEvent.change(time, { target: { value: '2026-11-30T12:23:54' } });
    fireEvent.click(verify);
    expect(settle).toBeDisabled();
    fireEvent.change(amount, { target: { value: '1000000' } });
    expect(verify).not.toBeChecked();
    fireEvent.change(ref, { target: { value: 'TX-146' } });
    fireEvent.click(verify);
    expect(settle).toBeDisabled();
    fireEvent.change(ref, { target: { value: 'TX-147' } });
    fireEvent.change(time, { target: { value: '2026-12-03T00:01' } });
    expect(screen.getByText(/Payment cannot be later/)).toBeVisible();
    fireEvent.click(verify);
    expect(settle).toBeDisabled();
    fireEvent.change(time, { target: { value: '2026-11-30T12:23:54' } });
    expect(verify).not.toBeChecked();
    expect(settle).toBeDisabled();
    fireEvent.click(verify);
    expect(settle).toBeEnabled();
    fireEvent.submit(settle.closest('form')!);
    expect(
      await screen.findByText(/Transfer recorded. Activation requires a second reviewer/),
    ).toHaveFocus();
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.post[0].url).toBe(request + '/settlement');
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      transactionRef: 'TX-147',
      amountSyp: 1_000_000,
      paidAt: new Date('2026-11-30T12:23:54').toISOString(),
      companyAccountVerified: true,
    });
  });

  it('prevents the statement recorder from also approving a manually inspected transfer', async () => {
    mount({ ...manual, settlementRecorded: true, canApprove: false });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect receipt' }));
    fireEvent.load(await screen.findByAltText('ShamCash transfer receipt'));
    expect(screen.getByText(/A second administrator must approve/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Approve payment/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Record received/ })).toBeNull();
    expect(mock.history.post).toHaveLength(0);
  });

  it('requires independent inspection after manual settlement and posts only the approval decision', async () => {
    mock.onPost(request + '/decision').reply(200, { status: 'approved' });
    mount({ ...manual, settlementRecorded: true, canApprove: true });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect receipt' }));
    const approve = screen.getByRole('button', { name: /Approve payment/ });
    expect(approve).toBeDisabled();
    fireEvent.load(await screen.findByAltText('ShamCash transfer receipt'));
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked the receipt/ }));
    fireEvent.click(approve);
    expect(await screen.findByText(/Transfer verified and subscription approved/)).toHaveFocus();
    expect(mock.history.post.map((req) => req.url)).toEqual([request + '/decision']);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ decision: 'approve', adminNote: '' });
  });

  it('lets a reviewer return a ShamCash receipt in Arabic without recording a transfer', async () => {
    localStorage.setItem('hsm.lang', 'ar');
    mock.onPost(request + '/decision').reply(200, { status: 'rejected' });
    mount(manual);
    fireEvent.click(screen.getByRole('button', { name: 'عرض الإيصال ومراجعته' }));
    fireEvent.load(await screen.findByAltText('إيصال الدفع عبر شام كاش'));
    fireEvent.click(screen.getByRole('checkbox', { name: /طلب إيصال جديد/ }));
    const reject = screen.getByRole('button', { name: 'رفض الإيصال وإرسال الرسالة' });
    expect(reject).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/رسالة للمهني/), {
      target: { value: 'الصورة غير واضحة' },
    });
    fireEvent.click(reject);
    await screen.findByText('تم تسجيل الإجراء.');
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      decision: 'reject',
      adminNote: 'الصورة غير واضحة',
    });
  });

  it('shows verified payment time and subscription dates independently from receipt upload', () => {
    const paidAt = '2026-11-30T10:27:00Z';
    const startsAt = '2026-12-02T00:00:00Z';
    const expiresAt = '2027-12-02T00:00:00Z';
    mount({ ...manual, status: 'approved', paidAt, startsAt, expiresAt });
    fireEvent.click(screen.getByText('Recent decisions'));
    fireEvent.click(screen.getByRole('button', { name: 'View receipt' }));
    for (const [label, value] of [
      ['Payment date and time', paidAt],
      ['Subscription starts', startsAt],
      ['Subscription ends', expiresAt],
    ]) {
      expect(screen.getByText(label).nextElementSibling?.querySelector('time')).toHaveAttribute(
        'dateTime',
        value,
      );
    }
    expect(screen.queryByLabelText('Incoming transfer reference')).toBeNull();
  });

  it('only opens the chosen receipt, links the provider dossier and reuses a single private preview for zoom', async () => {
    mount();
    expect(mock.history.get).toHaveLength(0);
    expect(screen.getByText(/oldest 1 of 60/)).toBeVisible();
    expect(screen.queryByText('test@example.test')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect receipt' }));
    expect(screen.getByText('test@example.test')).toBeVisible();
    expect(screen.getByText('Cleaning')).toBeVisible();
    expect(screen.getByText('4.7 / 5')).toBeVisible();
    const profile = new URL(
      screen.getByRole<HTMLAnchorElement>('link', { name: 'Full profile' }).href,
    );
    expect(profile.pathname).toBe('/admin/providers/profile-1');
    expect(directoryReturn(profile.search)).toBe('/admin/financials');
    fireEvent.load(await screen.findByAltText('Syriatel Cash transfer receipt'));
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge receipt' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Syriatel Cash transfer receipt' }),
    );
    const image = dialog.getByRole('img');
    expect(image).toHaveAttribute('src', 'blob:private');
    fireEvent.load(image);
    fireEvent.click(dialog.getByRole('button', { name: 'Zoom in' }));
    expect(dialog.getByText('200%')).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close review' }));
    expect(mock.history.get).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private');
  });

  it('keeps independent settlement for a manually reviewed country receipt without invoking OCR', async () => {
    mock.onPost(request + '/settlement').reply(200, { settlementRecorded: true });
    await inspect({ ...proof, manualReview: true });
    expect(screen.getByText('Under manual review')).toBeVisible();
    expect(screen.queryByText('Read numbers from receipt')).toBeNull();
    expect(screen.getByText(/Another administrator will approve/)).toBeVisible();
    const ref = screen.getByLabelText('Incoming transfer reference');
    const amount = screen.getByLabelText('Amount received in SYP');
    const confirm = screen.getByRole('checkbox', { name: /I checked the receipt/ });
    const settle = screen.getByRole('button', { name: 'Record received transfer' });
    fireEvent.change(ref, { target: { value: proof.transactionRef } });
    fireEvent.change(amount, { target: { value: '1000001' } });
    fireEvent.click(confirm);
    expect(settle).toBeDisabled();
    fireEvent.change(amount, { target: { value: '1000000' } });
    expect(confirm).not.toBeChecked();
    fireEvent.click(confirm);
    fireEvent.submit(settle.closest('form')!);
    await screen.findByText('Review action recorded.');
    expect(mock.history.post.map((req) => req.url)).toEqual([request + '/settlement']);
  });

  it('prefills editable suggestions, blocks mismatches and requires independent verification', async () => {
    mock
      .onPost(request + '/analyze')
      .reply(200, { transactionRef: 'TX-147', amountSyp: 1_000_001 });
    mock.onPost(request + '/settlement').reply(200, { settlementRecorded: true });
    await inspect();
    const confirm = screen.getByRole('checkbox', { name: /I checked the receipt/ });
    fireEvent.click(confirm);
    fireEvent.click(screen.getByRole('button', { name: 'Read numbers from receipt' }));
    await screen.findByText(/suggested values/);
    expect(confirm).not.toBeChecked();
    expect(screen.getByLabelText('Incoming transfer reference')).toHaveValue('TX-147');
    const amount = screen.getByLabelText('Amount received in SYP');
    expect(amount).toHaveValue(1_000_001);
    expect(mock.history.post).toHaveLength(1);
    fireEvent.click(confirm);
    const settle = screen.getByRole('button', { name: 'Record received transfer' });
    expect(settle).toBeDisabled();
    fireEvent.change(amount, { target: { value: '1000000' } });
    expect(settle).toBeEnabled();
    fireEvent.submit(settle.closest('form')!);
    await screen.findByText('Review action recorded.');
    expect(mock.history.post.map((req) => req.url)).toEqual([
      request + '/analyze',
      request + '/settlement',
    ]);
    expect(JSON.parse(mock.history.post[1].data)).toEqual({
      transactionRef: 'TX-147',
      amountSyp: 1_000_000,
    });
  });

  it('keeps entered data and manual settlement available if analysis is unavailable', async () => {
    mock.onPost(request + '/analyze').reply(503);
    await inspect();
    const reference = screen.getByLabelText('Incoming transfer reference');
    fireEvent.change(reference, { target: { value: 'TX-147' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read numbers from receipt' }));
    await screen.findByText(/Enter the details manually/);
    expect(reference).toHaveValue('TX-147');
    fireEvent.change(screen.getByLabelText('Amount received in SYP'), {
      target: { value: '1000000' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked the receipt/ }));
    expect(screen.getByRole('button', { name: 'Record received transfer' })).toBeEnabled();
  });

  it('sends an exclusive UTC end for the selected last day and refreshes the total', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    mock.onPost(request + '/decision').reply(200, { status: 'approved' });
    await inspect({ ...proof, canApprove: true, settlementRecorded: true });
    const day = new Date();
    day.setUTCMonth(day.getUTCMonth() + 6, 1);
    fireEvent.change(screen.getByLabelText(/Last covered day/), {
      target: { value: day.toISOString().slice(0, 10) },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked the receipt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve payment and grant period' }));
    await screen.findByText('Review action recorded.');
    day.setUTCDate(day.getUTCDate() + 1);
    day.setUTCHours(0, 0, 0, 0);
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      decision: 'approve',
      adminNote: '',
      expiresAt: day.toISOString(),
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: annualKeys.pending('admin-1') });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: annualKeys.queue('admin-1') });
  });
});

describe('Finance pagination', () => {
  it('continues from the last pending request rather than a recent decision and refreshes after review', async () => {
    const base = '/v1/admin/annual-plans';
    const queue = base + '/payments';
    const previous = { ...proof, id: 'previous', status: 'approved' };
    const next = { ...proof, id: 'payment-2', providerName: 'Ali' };
    let returned = false;
    mock.onGet(base).reply(200, { plans: [], history: [], shamCash: { enabled: true } });
    mock.onGet(queue + '/count').reply(() => [200, { count: returned ? 1 : 2 }]);
    mock
      .onGet(queue)
      .reply(({ params }) => [
        200,
        { proofs: params?.after ? (returned ? [] : [next]) : [proof, previous] },
      ]);
    mock
      .onGet(queue + '/payment-2/receipt')
      .reply(200, new Blob(['sample'], { type: 'image/png' }));
    mock.onPost(queue + '/payment-2/decision').reply(() => {
      returned = true;
      return [200, {}];
    });
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <LanguageProvider>
            <AdminPlanBuilderScreen initialPanel="payments" />
          </LanguageProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Load more requests' }));
    expect(await screen.findByText('Ali')).toBeVisible();
    expect(mock.history.get.filter((req) => req.url === queue).at(-1)?.params).toEqual({
      after: proof.id,
    });
    expect(screen.queryByRole('button', { name: 'Load more requests' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Inspect receipt' })[1]);
    fireEvent.load(await screen.findByAltText('Syriatel Cash transfer receipt'));
    fireEvent.click(screen.getByRole('checkbox', { name: /Reject this receipt/ }));
    fireEvent.change(screen.getByLabelText('Reason shown to the provider'), {
      target: { value: 'Please attach a clearer receipt' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(await screen.findByText('Review action recorded.')).toHaveFocus();
    expect(screen.queryByText('Ali')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Inspect receipt' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more requests' })).toBeNull();
  });
});
