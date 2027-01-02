import { afterEach, beforeEach, expect, it } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import PublishedGuides, { LandingJournal } from './PublishedGuides';

const path = '/v1/editorial/guides';
let mock: MockAdapter;
const example = {
  slug: 'wall-colour',
  title: 'لون غرفتك',
  summary: 'قارن الألوان',
  category: 'decor',
};
beforeEach(() => {
  mock = new MockAdapter(api);
  localStorage.setItem('hsm.lang', 'ar');
});
afterEach(() => mock.restore());
function open(view = <PublishedGuides />, entry = '/guides') {
  const router = createMemoryRouter([{ path: '/guides', element: view }], {
    initialEntries: [entry],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider>
        <RouterProvider router={router} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return router;
}

it('loads three approved titles anonymously on the landing section, without fetching full articles', async () => {
  mock.onGet(path).reply(200, { items: [example], more: true });
  open(<LandingJournal />);
  expect(await screen.findByRole('link', { name: example.title })).toHaveAttribute(
    'href',
    '/guides/wall-colour',
  );
  expect(mock.history.get).toHaveLength(1);
  expect(mock.history.get[0]).toMatchObject({
    params: { limit: 3, page: 1 },
    withCredentials: false,
  });
  expect(document.querySelector('img')?.src).toContain('/bamrak/journal/decor.webp');
});
it('keeps quick guides available when publication has not started', async () => {
  mock.onGet(path).reply(200, { items: [], more: false });
  open(<LandingJournal />);
  expect(screen.getByRole('link')).toHaveAttribute('href', '/guides');
  expect(screen.getByRole('heading')).toHaveTextContent('كيف تختار بين عرضين مختلفين؟');
});
it('uses only the article cover on a published card and keeps category art for older guides', async () => {
  const water = {
    slug: 'aleppo-water-pressure',
    title: 'ضغط المياه في حلب',
    summary: 'تجربة الضخ في الأحياء الشرقية',
    category: 'maintenance',
  };
  mock.onGet(path).reply(200, { items: [water, example], more: false });
  open();
  const image = await screen.findByRole('img', { name: /\S/u });
  expect(image).toHaveAttribute('src', '/bamrak/journal/aleppo-water-pressure-cover.webp');
  expect(screen.getByRole('link', { name: water.title })).toHaveAttribute(
    'href',
    '/guides/aleppo-water-pressure',
  );
  expect(screen.getByAltText('')).toHaveAttribute('src', '/bamrak/journal/decor.webp');
  expect(document.querySelectorAll('article img')).toHaveLength(2);
});
it('preserves search on pagination, resets to the first page when filtered and never displays stale results', async () => {
  mock
    .onGet(path)
    .reply((req) => [
      200,
      { items: req.params.category ? [] : [example], more: req.params.page === 1 },
    ]);
  const router = open();
  await screen.findByText(example.title);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' لون ' } });
  fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
  await screen.findByText(example.title);
  fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
  await waitFor(() => expect(mock.history.get.at(-1)?.params).toMatchObject({ page: 2, q: 'لون' }));
  expect(router.state.location.search).toBe('?page=2');
  expect(screen.getByRole('searchbox')).toHaveValue('لون');
  fireEvent.click(screen.getByRole('button', { name: 'تنظيف' }));
  await screen.findByText(/لا توجد مقالات/);
  expect(mock.history.get.at(-1)?.params).toMatchObject({
    page: 1,
    category: 'cleaning',
    q: 'لون',
  });
  expect(screen.queryByText(example.title)).toBeNull();
  expect(router.state.location.search).toBe('?category=cleaning');
  fireEvent.click(screen.getByRole('button', { name: 'عرض الكل' }));
  expect(await screen.findByText(example.title)).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('');
  await act(() => router.navigate(-1));
  expect(await screen.findByText(/لا توجد مقالات/)).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('لون');
  await act(() => router.navigate(-1));
  expect(await screen.findByText(example.title)).toBeVisible();
  expect(mock.history.get.at(-1)?.params).toMatchObject({ page: 2, q: 'لون' });
  expect(router.state.location.search).toBe('?page=2');
});
it('supports explicit retry and only renders article paths in the slug grammar', async () => {
  mock
    .onGet(path)
    .replyOnce(503)
    .onGet(path)
    .reply(200, {
      items: [example, { ...example, slug: '../admin', title: 'Private' }],
      more: false,
    });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'حاول مجددًا' }));
  expect(await screen.findByText(example.title)).toBeVisible();
  expect(screen.queryByText('Private')).toBeNull();
});

it('links the archive and all five pages for 30 publications and restores the page from history', async () => {
  mock.onGet(path).reply(({ params }) => [
    200,
    {
      items: [{ ...example, title: 'المقال ' + params.page }],
      total: 30,
      more: params.page < 5,
    },
  ]);
  const router = open(<PublishedGuides />, '/guides?page=2');
  expect(await screen.findByText('المقال 2')).toBeVisible();
  expect(mock.history.get[0].params).toMatchObject({ page: 2, limit: 7 });
  expect(screen.getByRole('link', { name: 'فهرس المقالات' })).toHaveAttribute(
    'href',
    '/guides-archive',
  );
  const pages = within(screen.getByRole('navigation', { name: 'صفحات المقالات' }));
  expect(pages.getByRole('link', { name: 'السابق' })).toHaveAttribute('href', '/guides');
  expect(pages.getByRole('link', { name: 'التالي' })).toHaveAttribute('href', '/guides?page=3');
  for (const n of [1, 3, 4, 5]) {
    expect(pages.getByRole('link', { name: 'صفحة ' + n.toLocaleString('ar') })).toHaveAttribute(
      'href',
      n === 1 ? '/guides' : '/guides?page=' + n,
    );
  }
  expect(pages.getByText((2).toLocaleString('ar'))).toHaveAttribute('aria-current', 'page');
  fireEvent.click(pages.getByRole('link', { name: 'صفحة ' + (5).toLocaleString('ar') }));
  expect(await screen.findByText('المقال 5')).toBeVisible();
  expect(router.state.location.search).toBe('?page=5');
  expect(screen.queryByRole('link', { name: 'التالي' })).toBeNull();
  expect(screen.getByRole('heading', { name: /المقالات/ })).toHaveFocus();
  await act(() => router.navigate(-1));
  expect(await screen.findByText('المقال 2')).toBeVisible();
  await act(() => router.navigate(1));
  expect(await screen.findByText('المقال 5')).toBeVisible();
});

it('bounds large page ranges and keeps category links independent of tracking parameters', async () => {
  localStorage.setItem('hsm.lang', 'en');
  mock.onGet(path).reply(200, { items: [example], more: true, total: 7000 });
  const router = open(<PublishedGuides />, '/guides?utm_source=campaign&category=decor&page=100');
  const pages = within(await screen.findByRole('navigation', { name: 'Article pages' }));
  expect(screen.getByRole('link', { name: 'Article index' })).toHaveAttribute(
    'href',
    '/guides-archive',
  );
  expect(pages.getAllByRole('link')).toHaveLength(6);
  expect(pages.getByRole('link', { name: 'Page 1000' })).toHaveAttribute(
    'href',
    '/guides?category=decor&page=1000',
  );
  expect(pages.getByRole('link', { name: 'Previous' })).toHaveAttribute(
    'href',
    '/guides?category=decor&page=99',
  );
  expect(pages.getByRole('link', { name: 'Page 1' })).toHaveAttribute(
    'href',
    '/guides?category=decor',
  );
  fireEvent.click(pages.getByRole('link', { name: 'Next' }));
  await waitFor(() =>
    expect(mock.history.get.at(-1)?.params).toMatchObject({ page: 101, category: 'decor' }),
  );
  expect(router.state.location.search).toBe('?category=decor&page=101');
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  await waitFor(() =>
    expect(mock.history.get.at(-1)?.params).toMatchObject({ page: 1, category: undefined }),
  );
  expect(router.state.location.search).toBe('');
  expect(screen.getByRole('heading', { name: /Articles.*page 1/ })).toHaveFocus();
});

it.each(['0', '-1', '1.1', '2e1', '010', '100000', '2&page=3'])(
  'ignores malformed page %s and keeps next links usable with the legacy API',
  async (value) => {
    mock.onGet(path).reply(200, { items: [example], more: true });
    open(<PublishedGuides />, '/guides?page=' + value + '&category=invalid&q=private');
    expect(await screen.findByRole('link', { name: 'التالي' })).toHaveAttribute(
      'href',
      '/guides?page=2',
    );
    expect(mock.history.get[0].params).toEqual({
      page: 1,
      limit: 7,
      category: undefined,
      q: undefined,
    });
    expect(screen.queryByRole('link', { name: 'السابق' })).toBeNull();
  },
);

it('offers a reset for a page emptied by withdrawals without linking to further empty pages', async () => {
  mock
    .onGet(path)
    .reply(({ params }) => [
      200,
      { items: params.page === 1 ? [example] : [], more: false, total: 1 },
    ]);
  const router = open(<PublishedGuides />, '/guides?page=99999');
  const reset = await screen.findByRole('button', { name: 'عرض الكل' });
  expect(screen.queryByRole('navigation')).toBeNull();
  fireEvent.click(reset);
  expect(await screen.findByText(example.title)).toBeVisible();
  expect(router.state.location.search).toBe('');
});
