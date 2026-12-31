import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import EditorialDesk from './EditorialDesk';
import PublishedGuides from './PublishedGuides';

const operator = vi.hoisted(() => ({
  id: 'admin-test',
  roles: ['admin'],
  status: 'ACTIVE',
  isPrimaryAdmin: false,
}));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: operator }) }));
const endpoint = '/v1/admin/editorial/articles';
const guide = {
  slug: 'budget',
  title: 'سعر الصيانة',
  summary: 'أجرة الكشف',
  body: 'المواد',
  version: 1,
  stage: 'draft',
  live: false,
};
let mock: MockAdapter;
function open(page = <EditorialDesk />) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider>{page}</LanguageProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  operator.roles = ['admin'];
  operator.isPrimaryAdmin = false;
  window.localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
  mock.onGet(endpoint).reply(200, { items: [guide], more: false });
});
afterEach(() => mock.restore());

describe('Knowledge centre', () => {
  it('does not request protected drafts for customers', () => {
    operator.roles = ['customer'];
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('Administrator access required');
    expect(mock.history.get).toHaveLength(0);
  });
  it('saves plain text only, then submits the saved revision without publishing it', async () => {
    mock.onPut(endpoint + '/budget').reply(200, guide);
    mock.onPost(endpoint + '/budget/submit').reply(201, { ...guide, stage: 'review', version: 2 });
    open();
    for (const [label, value] of [
      ['Address', guide.slug],
      ['Arabic title', guide.title],
      ['Search description', guide.summary],
      ['Article text', guide.body],
    ])
      fireEvent.change(screen.getByLabelText(new RegExp(label)), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Submit for review' }));
    expect(await screen.findByText('Sent for review.')).toBeVisible();
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      title: guide.title,
      summary: guide.summary,
      body: guide.body,
      version: 0,
    });
    expect(JSON.parse(mock.history.post[0].data)).toEqual({ version: 1 });
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.getByLabelText(/Arabic title/)).toHaveAttribute('readonly');
  });
  it('asks the primary administrator to confirm publication and withdrawal', async () => {
    operator.isPrimaryAdmin = true;
    mock.onGet(endpoint + '/budget').reply(200, { ...guide, stage: 'review' });
    mock
      .onPost(endpoint + '/budget/review')
      .replyOnce(201, { ...guide, stage: 'published', live: true, version: 2 })
      .onPost(endpoint + '/budget/review')
      .replyOnce(201, { ...guide, version: 3 });
    open();
    fireEvent.click(await screen.findByText(guide.title));
    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('link', { name: 'Open published version' })).toHaveAttribute(
      'href',
      '/guides/budget',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Open published version' })).toBeNull(),
    );
    expect(mock.history.post.map((req) => JSON.parse(req.data))).toEqual([
      { decision: 'publish', version: 1 },
      { decision: 'withdraw', version: 2 },
    ]);
  });
  it('links to public HTML, including on an anonymous visit', async () => {
    operator.roles = [];
    mock.onGet('/v1/editorial/guides').reply(200, { items: [guide], more: false });
    open(<PublishedGuides />);
    expect(await screen.findByRole('link', { name: guide.title })).toHaveAttribute(
      'href',
      '/guides/budget',
    );
    expect(mock.history.get[0].withCredentials).toBe(false);
  });
});
