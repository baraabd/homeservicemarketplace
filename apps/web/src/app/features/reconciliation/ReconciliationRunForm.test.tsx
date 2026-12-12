import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { ReconciliationRunForm } from './ReconciliationRunForm';
import { syntheticRuns, syntheticRun } from './reconciliation.test-fixtures';

describe('authority-bound reconciliation run form', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    localStorage.clear();
    mock = new MockAdapter(api);
  });
  afterEach(() => {
    cleanup();
    mock.restore();
  });
  function mount(data = syntheticRuns()) {
    return render(
      <LanguageProvider>
        <ReconciliationRunForm
          data={data}
          userId="maker-01"
          fresh
          onRefresh={vi.fn()}
          onForbidden={vi.fn()}
        />
      </LanguageProvider>,
    );
  }
  function fill(endsAt = '2026-12-01T01:00:00') {
    fireEvent.change(screen.getByLabelText('Approved currency'), { target: { value: 'SEK' } });
    fireEvent.change(screen.getByLabelText('Window start (UTC)'), {
      target: { value: '2026-12-01T00:00:00' },
    });
    fireEvent.change(screen.getByLabelText('Window end (UTC)'), { target: { value: endsAt } });
  }
  it('offers only server-approved currencies and sends the exact current source identity', async () => {
    mock.onPost('/v1/money/reconciliation/runs').reply(200, syntheticRun());
    mount();
    expect(screen.queryByRole('option', { name: 'USD' })).toBeNull();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Start comparison' }));
    await screen.findByText(
      'The server accepted the comparison request. Follow the run state below; it is not yet a completed reconciliation.',
    );
    expect(JSON.parse(mock.history.post[0].data)).toMatchObject({
      currency: 'SEK',
      expectedSourceId: 'synthetic-source',
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2026-12-01T01:00:00.000Z',
    });
  });
  it('rejects future and oversized windows before submitting', async () => {
    mount();
    fill('2026-12-20T01:00:00');
    fireEvent.click(screen.getByRole('button', { name: 'Start comparison' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('valid closed window');
    expect(mock.history.post).toHaveLength(0);
    fill('2026-12-02T00:00:01');
    fireEvent.click(screen.getByRole('button', { name: 'Start comparison' }));
    expect(mock.history.post).toHaveLength(0);
  });
  it('locks uncertain submissions and explicitly retries the same window and key', async () => {
    mock.onPost('/v1/money/reconciliation/runs').networkErrorOnce();
    mock.onPost('/v1/money/reconciliation/runs').reply(200, syntheticRun());
    mount();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Start comparison' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry the same request' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
    expect(mock.history.post[0].data).toBe(mock.history.post[1].data);
  });
  it('does not expose a run form when no independent source has been configured', () => {
    mount({ ...syntheticRuns(), canRun: false, allowedCurrencies: [], source: null });
    expect(screen.queryByRole('button', { name: 'Start comparison' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('No successful comparison');
  });
  it('distinguishes read-only access from absence of a successful window', () => {
    mount({
      ...syntheticRuns(),
      canRun: false,
      status: {
        state: 'AVAILABLE',
        runId: 'verified-run',
        lastSuccessAt: '2026-12-01T01:00:00.000Z',
        reason: 'SANDBOX_WINDOW_VERIFIED',
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent('permissions');
    expect(screen.queryByText(/No successful comparison/)).toBeNull();
  });
});
