import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../../lib/api';
import { GuestFunnelPanel } from './GuestFunnelPanel';

const path = '/v1/admin/analytics/guest-funnel';
const range = { from: '2026-03-01', to: '2026-03-07' };
const counts = { explore: 13, service: 9, answered: 5, verification: 6, verified: 4, published: 3 };
let mock: MockAdapter;

beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

function panel(isAr = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GuestFunnelPanel isAr={isAr} range={range} />
    </QueryClientProvider>,
  );
}

describe('guest activity on the admin dashboard', () => {
  it('requests only the selected date range when expanded and reports actions, not unique visitors', async () => {
    mock.onGet(path).reply(200, { range, counts });
    panel();
    expect(mock.history.get).toHaveLength(0);
    fireEvent.click(screen.getByText('Guest request activity'));
    expect(await screen.findByText('Published request')).toBeInTheDocument();
    expect(screen.getByText('13')).toBeInTheDocument();
    expect(screen.getByText(/more than once/)).toBeInTheDocument();
    expect(mock.history.get[0].params).toEqual(range);
  });

  it('recovers in Arabic after an optional analytics request fails', async () => {
    mock.onGet(path).replyOnce(503);
    mock.onGet(path).reply(200, { range, counts });
    panel(true);
    fireEvent.click(screen.getByText('مراحل طلب الخدمة للزوار'));
    fireEvent.click(await screen.findByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByText('نشر الطلب')).toBeInTheDocument();
    expect(mock.history.get).toHaveLength(2);
  });
});
