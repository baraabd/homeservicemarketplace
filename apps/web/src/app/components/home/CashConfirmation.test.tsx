import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import type { CashExecution } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { BookingActions } from '../provider/bookings/BookingActions';
import { CashConfirmation } from './CashConfirmation';

const awaiting: CashExecution = {
  state: 'awaiting_customer_confirmation',
  paymentMethod: 'CASH',
  commissionAmountSyp: 0,
  autoCloseAt: '2026-12-17T14:00:00.000Z',
};
let mock: MockAdapter;
let client: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  window.localStorage.setItem('hsm.lang', 'ar');
});

afterEach(() => {
  client.clear();
  mock.restore();
  window.localStorage.removeItem('hsm.lang');
});

describe('Cash job actions', () => {
  it('sends one confirmation for this customer booking and explains a conflict', async () => {
    mock.onPost('/v1/me/bookings/job-1/confirm-cash').reply(409, {});
    render(
      <QueryClientProvider client={client}>
        <CashConfirmation lang="ar" bookingId="job-1" execution={awaiting} />
      </QueryClientProvider>,
    );
    const button = screen.getByRole('button', { name: 'أؤكد إنجاز العمل والدفع نقداً' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر التأكيد');
    expect(mock.history.post).toHaveLength(1);
    expect(button).toBeEnabled();
  });

  it('does not present an automatic closure as a customer payment confirmation', () => {
    render(
      <QueryClientProvider client={client}>
        <CashConfirmation
          lang="en"
          bookingId="job-1"
          execution={{ ...awaiting, state: 'auto_closed' }}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/closed automatically/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['ACTIVE_JOB_CAPACITY_EXCEEDED', 'بلغت حد الأعمال المتزامنة'],
    ['JOB_NOT_READY', 'الحجوزات التي تسبقه'],
  ])('allows another start attempt after a queued job was blocked by %s', async (reason, copy) => {
    const queued: CashExecution = { ...awaiting, state: 'queued', autoCloseAt: null };
    const start = '/v1/provider/bookings/job-1/start';
    mock.onPost(start).replyOnce(409, { error: { details: { reason } } });
    mock.onPost(start).replyOnce(200, {
      booking: {
        id: 'job-1',
        status: 'IN_PROGRESS',
        execution: { ...queued, state: 'in_progress' },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <BookingActions bookingId="job-1" status="SCHEDULED" execution={queued} />
        </LanguageProvider>
      </QueryClientProvider>,
    );
    const button = screen.getByRole('button', { name: 'ابدأ العمل إذا توفرت سعة' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(copy);
    expect(mock.history.post).toHaveLength(1);
    expect(button).toBeEnabled();
    // The plan can change without another booking event or a refreshed page.
    fireEvent.click(button);
    expect(await screen.findByText('بدأ العمل.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mock.history.post).toHaveLength(2);
  });

  it('keeps cancellation available while queued, then presents the cash action only during execution', async () => {
    const view = (state: CashExecution['state']) => (
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <BookingActions
            bookingId="job-1"
            status={state === 'queued' ? 'SCHEDULED' : 'IN_PROGRESS'}
            execution={{ ...awaiting, state }}
          />
        </LanguageProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(view('queued'));
    expect(screen.getByText('في قائمة الانتظار')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إلغاء الحجز' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'ابدأ العمل' })).toBeNull();
    rerender(view('in_progress'));
    mock
      .onPost('/v1/provider/bookings/job-1/complete')
      .reply(200, { booking: { id: 'job-1', status: 'IN_PROGRESS', execution: awaiting } });
    fireEvent.click(screen.getByRole('button', { name: 'إنهاء العمل واستلام الكاش' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(await screen.findByText('بانتظار تأكيد العميل')).toBeInTheDocument();
    rerender(view('awaiting_customer_confirmation'));
    expect(screen.queryByRole('button')).toBeNull();
  });
});
