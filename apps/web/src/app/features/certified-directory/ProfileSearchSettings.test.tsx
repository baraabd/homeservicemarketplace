import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { ProfileSearchSettings } from './ProfileSearchSettings';

const path = '/v1/me/provider/public-profile/consent';
const state = {
  granted: false,
  eligible: true,
  version: 'directory-search-v1',
  revision: 0,
  url: null,
  preview: { name: 'أحمد', city: 'حلب', services: ['كهرباء'] },
};
const published = {
  ...state,
  granted: true,
  revision: 1,
  url: 'https://bamrak.com/professionals/de092fa9-1408-4701-9ae3-411bd2baf974',
};
let mock: MockAdapter;
beforeEach(() => {
  mock = new MockAdapter(api);
});
afterEach(() => mock.restore());

function open(ar = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProfileSearchSettings ar={ar} profileId="only-for-local-query" />
    </QueryClientProvider>,
  );
  expect(mock.history.get).toHaveLength(0);
  fireEvent.click(screen.getByRole('button'));
}
describe('Search publication preferences', () => {
  it('discloses the fields, requires affirmative consent and lets the owner withdraw', async () => {
    mock
      .onGet(path)
      .replyOnce(200, state)
      .onGet(path)
      .replyOnce(200, published)
      .onGet(path)
      .reply(200, { ...state, revision: 2 });
    mock.onPut(path).reply(204);
    mock.onDelete(path).reply(204);
    open();
    const check = await screen.findByRole('checkbox');
    const publish = screen.getByRole('button', { name: 'نشر صفحة البحث' });
    expect(screen.getByText('أحمد')).toBeInTheDocument();
    expect(check).not.toBeChecked();
    expect(publish).toBeDisabled();
    expect(mock.history.put).toHaveLength(0);
    fireEvent.click(check);
    fireEvent.click(publish);
    expect(await screen.findByRole('link')).toHaveAttribute('href', published.url);
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      version: state.version,
      revision: 0,
      accepted: true,
    });
    const revoke = await screen.findByRole('button', { name: /سحب الموافقة/ });
    await waitFor(() => expect(revoke).toBeEnabled());
    fireEvent.click(revoke);
    expect(await screen.findByRole('checkbox')).not.toBeChecked();
    expect(mock.history.delete).toHaveLength(1);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
  it('keeps withdrawal available while a plan is ineligible', async () => {
    mock.onGet(path).reply(200, { ...published, eligible: false, preview: null, url: null });
    open(false);
    expect(await screen.findByRole('button', { name: /Withdraw consent/ })).toBeEnabled();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
  it('cannot accept unknown wording on behalf of the owner', async () => {
    mock.onGet(path).reply(200, { ...state, version: 'future-terms' });
    open(false);
    expect(await screen.findByText(/Update the app/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
  it('shows a conflict and forgets the previous selection after a failed grant', async () => {
    mock.onGet(path).reply(200, state);
    mock.onPut(path).reply(409);
    open(false);
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish search page' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
