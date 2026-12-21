import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../../lib/api';
import { IdentityScanSettings } from './IdentityScanSettings';

const path = '/v1/admin/verification/scan-settings';
const automatic = { mode: 'CLAMAV', configured: false, ready: null };
const manual = { ...automatic, mode: 'MANUAL', configured: true };
let mock: MockAdapter;
let client: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  client = new QueryClient();
});
afterEach(() => {
  mock.restore();
  client.clear();
});

function open(lang = 'en') {
  render(
    <QueryClientProvider client={client}>
      <IdentityScanSettings lang={lang} />
    </QueryClientProvider>,
  );
}

describe('Identity document screening', () => {
  it('requires an explicit save to enable manual preview even when no scanner is configured', async () => {
    const reviewKey = ['admin', 'providers', 'detail', 'one', 'review'];
    const queueKey = ['admin', 'verification', 'queue'];
    client.setQueryData(reviewKey, {});
    client.setQueryData(queueKey, {});
    mock.onGet(path).reply(200, automatic);
    mock.onPut(path, { mode: 'MANUAL' }).reply(200, { ...automatic, mode: 'MANUAL' });
    open('ar');
    expect(screen.getByRole('region', { name: 'فحص وثائق الهوية' })).toHaveAttribute('dir', 'rtl');
    expect(await screen.findByRole('radio', { name: /الآلي/ })).toBeChecked();
    const save = screen.getByRole('button', { name: 'حفظ طريقة الفحص' });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'المراجعة اليدوية' }));
    expect(screen.getByText(/ينطبق التغيير/)).toBeVisible();
    expect(mock.history.put).toHaveLength(0);
    fireEvent.click(save);
    expect(await screen.findByText('حُفظت طريقة الفحص.')).toBeVisible();
    expect(mock.history.put).toHaveLength(1);
    expect(mock.history.post).toHaveLength(0);
    expect(client.getQueryState(reviewKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(queueKey)?.isInvalidated).toBe(true);
    expect(save).toBeDisabled();
  });

  it('requires a successful synthetic probe before switching back to ClamAV', async () => {
    mock.onGet(path).reply(200, manual);
    mock.onPost(`${path}/test`).replyOnce(200, { ...manual, ready: false });
    mock.onPost(`${path}/test`).reply(200, { ...manual, ready: true });
    mock
      .onPut(path, { mode: 'CLAMAV' })
      .reply(200, { ...automatic, configured: true, ready: true });
    open();
    fireEvent.click(await screen.findByRole('radio', { name: /Automatic/ }));
    const save = screen.getByRole('button', { name: 'Save screening mode' });
    expect(save).toBeDisabled();
    const test = screen.getByRole('button', { name: 'Test ClamAV' });
    fireEvent.click(test);
    expect(await screen.findByText(/sample scan failed/)).toBeVisible();
    expect(save).toBeDisabled();
    fireEvent.click(test);
    await waitFor(() => expect(save).toBeEnabled());
    expect(mock.history.post).toHaveLength(2);
    expect(mock.history.post[0].data).toBeUndefined();
    expect(mock.history.put).toHaveLength(0);
    fireEvent.click(save);
    expect(await screen.findByText('Screening mode saved.')).toBeVisible();
    expect(mock.history.put).toHaveLength(1);
    expect(screen.getByRole('radio', { name: /Automatic/ })).toBeChecked();
  });

  it('does not expose mode controls to a reviewer without policy access', async () => {
    mock.onGet(path).reply(403, { error: { message: 'private details' } });
    open();
    expect(await screen.findByText(/permission is required/)).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/private details/)).toBeNull();
    expect(mock.history.get).toHaveLength(1);
  });

  it('disables editing if the admin loses policy permission while saving', async () => {
    mock.onGet(path).replyOnce(200, automatic);
    mock.onGet(path).reply(403);
    mock.onPut(path).reply(403);
    open();
    fireEvent.click(await screen.findByRole('radio', { name: 'Manual review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save screening mode' }));
    expect(await screen.findByText(/permission is required/)).toBeVisible();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Screening mode saved.')).toBeNull();
  });

  it('does not present malformed responses as a valid mode', async () => {
    mock.onGet(path).replyOnce(200, { mode: 'OTHER' });
    mock.onGet(path).reply(200, manual);
    open();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByRole('radio', { name: 'Manual review' })).toBeChecked();
  });

  it('re-reads the mode when saving fails and never renders raw server errors', async () => {
    mock.onGet(path).reply(200, automatic);
    mock.onPut(path).reply(503, { error: { message: 'sensitive endpoint details' } });
    open();
    fireEvent.click(await screen.findByRole('radio', { name: 'Manual review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save screening mode' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Save not confirmed/);
    expect(mock.history.get).toHaveLength(2);
    expect(screen.queryByText(/sensitive endpoint details|Screening mode saved/)).toBeNull();
    expect(screen.getByText('Current').closest('label')).toHaveTextContent(/Automatic/);
  });
});
