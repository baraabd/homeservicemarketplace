import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';

import { api } from '../../../lib/api';
import { LandingActivity } from './LandingActivity';

const endpoint = '/v1/services/activity';
const asOf = '2026-12-31T12:00:00.000Z';
let mock: MockAdapter;
let client: QueryClient;

beforeEach(() => {
  mock = new MockAdapter(api);
  client = new QueryClient();
});
afterEach(() => {
  client.clear();
  mock.restore();
});

function show(lang: 'ar' | 'en') {
  return (
    <QueryClientProvider client={client}>
      <LandingActivity lang={lang} />
    </QueryClientProvider>
  );
}

describe('Landing activity', () => {
  it('displays only eligible aggregates, with no identity, filters or second language fetch', async () => {
    mock.onGet(endpoint).reply(200, {
      asOf,
      requests: 15,
      offers: null,
      completed: 5,
      privateNote: 'Do not render this',
    });
    const view = render(show('en'));
    expect(await screen.findByText('Requests posted')).toBeInTheDocument();
    expect(screen.getByText('15+')).toBeInTheDocument();
    expect(screen.getByText('5+')).toBeInTheDocument();
    expect(screen.queryByText('Offers submitted')).not.toBeInTheDocument();
    expect(screen.queryByText('Do not render this')).not.toBeInTheDocument();
    view.rerender(show('ar'));
    const region = screen.getByRole('region', { name: 'نشاط بأمرك في سوريا' });
    expect(region).toHaveAttribute('dir', 'rtl');
    expect(region).toHaveTextContent('خدمات مكتملة');
    expect(mock.history.get).toHaveLength(1);
    expect(mock.history.get[0].withCredentials).toBe(false);
    expect(mock.history.get[0].params).toBeUndefined();
  });

  it.each([
    [200, { asOf, requests: null, offers: null, completed: null }],
    [200, { asOf, requests: 1, offers: '10', completed: 13 }],
    [200, { asOf: 'unknown', requests: 5 }],
    [200, '<html>fallback</html>'],
    [503, {}],
  ] as const)('does not make claims when the response is %s %j', async (status, data) => {
    mock.onGet(endpoint).reply(status, data);
    const view = render(show('ar'));
    await waitFor(() => {
      expect(mock.history.get).toHaveLength(1);
      expect(client.isFetching()).toBe(0);
    });
    expect(view.container).toBeEmptyDOMElement();
  });
});
