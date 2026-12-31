import { afterEach, beforeEach, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
function open(view = <PublishedGuides />) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider>{view}</LanguageProvider>
    </QueryClientProvider>,
  );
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
  open();
  await screen.findByText(example.title);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' لون ' } });
  fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
  await screen.findByText(example.title);
  fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
  await waitFor(() => expect(mock.history.get.at(-1)?.params).toMatchObject({ page: 2, q: 'لون' }));
  fireEvent.click(screen.getByRole('button', { name: 'تنظيف' }));
  await screen.findByText(/لا توجد مقالات/);
  expect(mock.history.get.at(-1)?.params).toMatchObject({
    page: 1,
    category: 'cleaning',
    q: 'لون',
  });
  expect(screen.queryByText(example.title)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'عرض الكل' }));
  expect(await screen.findByText(example.title)).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('');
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
