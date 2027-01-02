import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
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
      category: 'planning',
      sponsor: null,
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
    open(
      <MemoryRouter initialEntries={['/guides']}>
        <PublishedGuides />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('link', { name: guide.title })).toHaveAttribute(
      'href',
      '/guides/budget',
    );
    expect(mock.history.get[0].withCredentials).toBe(false);
  });
});

const sponsor = {
  name: 'متجر الدهانات',
  url: 'https://paint.example.com/offers',
  text: 'اكتشف مجموعة الألوان الجديدة',
  cta: 'شاهد المجموعة',
  position: 'mid',
  startDate: '2027-01-05',
  endDate: '2027-01-10',
};
function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function loadGuide(fields: Record<string, unknown> = {}) {
  mock
    .onGet(endpoint + '/budget')
    .reply(200, { ...guide, category: 'planning', sponsor: null, ...fields });
  open();
  fireEvent.click(await screen.findByText(guide.title));
  await screen.findByDisplayValue(guide.title);
}

describe('Sponsored articles', () => {
  it('previews a mid-article placement without sending a request to the advertiser and saves a reviewed draft', async () => {
    const body = '## عروض الأسعار\n\nقارن عروض الأسعار المتاحة.';
    mock
      .onPut(endpoint + '/budget')
      .reply(200, { ...guide, body, category: 'decor', sponsor, version: 2 });
    await loadGuide();
    edit('Category', 'decor');
    edit('Article text', body);
    fireEvent.click(screen.getByRole('button', { name: 'Add ad' }));
    for (const [label, value] of [
      ['Advertiser', sponsor.name],
      ['Ad text', sponsor.text],
      ['Button text', sponsor.cta],
      ['Ad position', sponsor.position],
      ['Destination URL', sponsor.url],
      ['First day', sponsor.startDate],
      ['Last day', sponsor.endDate],
    ])
      edit(label, value);
    fireEvent.click(screen.getByRole('button', { name: 'Preview article' }));
    expect(screen.getByRole('heading', { name: 'عروض الأسعار' })).toBeVisible();
    const card = screen.getByRole('region', { name: 'معاينة الإعلان' });
    expect(card).toHaveTextContent(sponsor.name);
    expect(card).toHaveTextContent('paint.example.com');
    expect(card.previousElementSibling).toHaveTextContent('قارن عروض الأسعار');
    expect(screen.getByRole('article').querySelector('img')).toHaveAttribute(
      'src',
      '/bamrak/journal/decor.webp',
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.get.every((entry) => entry.url?.startsWith(endpoint))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved.')).toBeVisible();
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      title: guide.title,
      summary: guide.summary,
      body,
      version: 1,
      category: 'decor',
      sponsor,
    });
  });
  it('prevents scripts, markup, hidden characters and reversed dates in the paid placement', async () => {
    await loadGuide({ sponsor });
    const save = screen.getByRole('button', { name: 'Save draft' });
    edit('Destination URL', 'javascript:alert(1)');
    expect(screen.getByRole('alert')).toHaveTextContent('public HTTPS');
    expect(save).toBeDisabled();
    edit('Destination URL', sponsor.url);
    edit('Last day', '2027-01-01');
    expect(screen.getByRole('alert')).toHaveTextContent('on or after');
    expect(save).toBeDisabled();
    edit('Last day', '2027-01-05');
    expect(save).toBeEnabled();
    edit('Ad text', '<script>alert(1)</script>');
    expect(save).toBeDisabled();
    edit('Ad text', 'con\u202efusing text');
    expect(save).toBeDisabled();
    expect(mock.history.put).toHaveLength(0);
  });
  it('saves an explicit ad removal without taking down the published version', async () => {
    mock
      .onPut(endpoint + '/budget')
      .reply(200, { ...guide, sponsor: null, live: true, version: 2 });
    await loadGuide({ sponsor, stage: 'published', live: true });
    fireEvent.click(screen.getByRole('button', { name: 'Remove ad' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved.')).toBeVisible();
    expect(JSON.parse(mock.history.put[0].data)).toMatchObject({ sponsor: null, version: 1 });
    expect(screen.getByRole('link', { name: 'Open published version' })).toBeVisible();
    expect(mock.history.post).toHaveLength(0);
  });
  it('requires explicit primary-admin confirmation for the frozen ad, resetting it on cancel', async () => {
    operator.isPrimaryAdmin = true;
    mock
      .onPost(endpoint + '/budget/review')
      .reply(201, { ...guide, sponsor, stage: 'published', live: true, version: 2 });
    await loadGuide({ sponsor, stage: 'review' });
    expect(screen.getByLabelText('Advertiser')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Category')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Remove ad' })).toBeNull();
    const publish = screen.getByRole('button', { name: 'Publish' });
    fireEvent.click(publish);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(publish);
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('The article is now public.')).toBeVisible();
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      decision: 'publish',
      version: 1,
      sponsorReviewed: true,
    });
  });
  it('filters on the server while keeping the open draft and retaining the text on a conflict', async () => {
    mock.onPut(endpoint + '/budget').reply(409, {});
    await loadGuide();
    edit('Arabic title', 'سعر الدهان');
    edit('Search articles', 'حلب');
    edit('Filter articles by topic', 'decor');
    await waitFor(() =>
      expect(mock.history.get.at(-1)?.params).toEqual({ page: 1, category: 'decor', q: 'حلب' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Copy your edits');
    expect(screen.getByLabelText('Arabic title')).toHaveValue('سعر الدهان');
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  });
});
