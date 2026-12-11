import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { AdminFinancialOperations } from '../financial-operations/AdminFinancialOperations';
import { syntheticCase, syntheticRuns } from './reconciliation.test-fixtures';

vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: { id: 'maker-01' } }) }));
describe('joined admin reconciliation workspace (HTTP doubles)', () => {
  let mock: MockAdapter;
  let client: QueryClient;
  beforeEach(() => {
    localStorage.clear();
    mock = new MockAdapter(api);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mock.onGet('/v1/money/reconciliation/runs').reply(200, syntheticRuns());
    mock.onGet('/v1/money/operations/reconciliation').reply(200, {
      items: [{ id: 'exception-01', kind: 'AMOUNT_MISMATCH', resolvedAt: null }],
      nextCursor: null,
    });
    mock.onGet('/v1/money/reconciliation/exceptions/exception-01').reply(200, syntheticCase());
    mock.onGet('/v1/money/reconciliation/exceptions/exception-01/proposals').reply(200, {
      contractVersion: 'hsm.reconciliation.v2',
      items: [],
      limit: 25,
      nextBeforeRevision: null,
    });
  });
  afterEach(() => {
    cleanup();
    client.clear();
    mock.restore();
  });
  function mount() {
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/admin/financial-operations?workspace=reconciliation']}>
          <AdminFinancialOperations />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  it('opens the actual admin entry directly without loading unrelated finance records', async () => {
    mount();
    expect(
      await screen.findByRole('button', { name: 'Inspect difference: exception-01' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('heading', { name: 'Reconciliation workspace', level: 1 }),
    ).toBeVisible();
    expect(mock.history.get).toHaveLength(2);
    expect(mock.history.post).toHaveLength(0);
  });
  it('hides private rows immediately when refreshed permissions are denied', async () => {
    mount();
    await screen.findByRole('button', { name: 'Inspect difference: exception-01' });
    mock.onGet('/v1/money/reconciliation/runs').reply(403, {});
    fireEvent.click(screen.getByRole('button', { name: 'Refresh current state' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot access');
    expect(screen.queryByText('exception-01')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start comparison' })).toBeNull();
  });
  it('keeps entered review data when language changes inside the accessible dialog', async () => {
    mount();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Inspect difference: exception-01' }),
    );
    const dialog = await screen.findByRole('dialog');
    const reason = await within(dialog).findByLabelText('Reason code');
    fireEvent.change(reason, { target: { value: 'SOURCE_CHECKED' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch to Arabic' }));
    expect(within(dialog).getByLabelText('رمز السبب')).toHaveValue('SOURCE_CHECKED');
    expect(dialog).toHaveAttribute('dir', 'rtl');
    fireEvent.click(within(dialog).getByRole('button', { name: 'إغلاق المراجعة' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
