import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import EditorialDesk from './EditorialDesk';
import { aleppoAcGuide } from './aleppo-ac-guide';
import { articlePath, editorialEndpoint } from './editorial-api';
import { importGuide, prepareGuides } from './guide-import';

const actor = vi.hoisted(() => ({
  id: 'editor',
  roles: ['admin'],
  status: 'ACTIVE',
  isPrimaryAdmin: true,
}));
const guide = vi.hoisted(() => ({
  slug: 'repair-advice',
  title: 'نصائح للصيانة',
  summary: 'تكلفة الصيانة',
  category: 'maintenance' as const,
  body: '## قبل المعاينة\n\nاطلب عرضاً مكتوباً.',
  sponsor: null,
}));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: actor }) }));
vi.mock('./syrian-guides', () => ({ syrianGuides: [guide] }));

const path = articlePath(guide.slug);
const [draft] = prepareGuides([guide]);
const saved = { ...draft, version: 1, sponsored: false };
const review = { ...saved, version: 2, stage: 'review' };
const published = { ...saved, version: 3, stage: 'published', live: true };
let mock: MockAdapter;

beforeEach(() => {
  window.localStorage.setItem('hsm.lang', 'en');
  actor.isPrimaryAdmin = true;
  mock = new MockAdapter(api);
  mock.onGet(editorialEndpoint).reply(200, { items: [], more: false });
});
afterEach(() => mock.restore());

function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider>
        <EditorialDesk />
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

async function preview() {
  open();
  click('Preview collection');
  await screen.findByText(guide.title);
}

describe('Syrian guide collection', () => {
  it('does not expose import controls to secondary administrators', () => {
    actor.isPrimaryAdmin = false;
    open();
    expect(screen.queryByText('Preview collection')).toBeNull();
    expect(screen.queryByText('Preview Aleppo AC moving guide')).toBeNull();
    expect(screen.queryByText(guide.title)).toBeNull();
  });

  it('previews locally and requires additional confirmation before publishing', async () => {
    mock.onGet(path).reply(404);
    mock.onPut(path).reply(200, saved);
    mock.onPost(path + '/submit').reply(201, review);
    mock.onPost(path + '/review').reply(201, published);
    await preview();
    fireEvent.click(screen.getByText(guide.title));
    expect(screen.getByRole('heading', { name: 'قبل المعاينة' })).toBeVisible();
    click('Import and publish all');
    click('Cancel');
    expect(mock.history.get.every(({ url }) => url === editorialEndpoint)).toBe(true);
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
    click('Import and publish all');
    click('Confirm and publish collection');
    expect(await screen.findByText('Newly published 1')).toBeVisible();
    expect(mock.history.put).toHaveLength(1);
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      version: 0,
      title: guide.title,
      summary: guide.summary,
      category: guide.category,
      body: guide.body,
      sponsor: null,
    });
    expect(mock.history.post.map((request) => [request.url, JSON.parse(request.data)])).toEqual([
      [path + '/submit', { version: 1 }],
      [path + '/review', { decision: 'publish', version: 2 }],
    ]);
  });

  it('imports only drafts and retains unsaved text in the editor', async () => {
    mock.onGet(path).reply(404);
    mock.onPut(path).reply(200, saved);
    await preview();
    fireEvent.change(screen.getByLabelText('Arabic title'), { target: { value: 'مشروعي' } });
    click('Import as drafts');
    expect(await screen.findByText('Saved as drafts 1')).toBeVisible();
    expect(screen.getByLabelText('Arabic title')).toHaveValue('مشروعي');
    expect(mock.history.post).toHaveLength(0);
  });

  it('leaves the open slug untouched even when the editor has not saved yet', async () => {
    await preview();
    fireEvent.change(screen.getByLabelText(/Address under/), { target: { value: guide.slug } });
    click('Import and publish all');
    click('Confirm and publish collection');
    expect(await screen.findByText('Open in the editor')).toBeVisible();
    expect(mock.history.get.some(({ url }) => url === path)).toBe(false);
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it('reports throttling without automatic retries', async () => {
    mock.onGet(path).reply(429);
    await preview();
    click('Import as drafts');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait a minute');
    expect(mock.history.get.filter(({ url }) => url === path)).toHaveLength(1);
    expect(mock.history.put).toHaveLength(0);
  });
});

describe('Standalone Aleppo guide', () => {
  const button = 'Preview Aleppo AC moving guide';
  const address = articlePath(aleppoAcGuide.slug);

  it('only previews a missing article until the editor saves it for review', async () => {
    mock.onGet(address).reply(404);
    mock.onPut(address).reply(200, { ...saved, ...aleppoAcGuide });
    open();
    click(button);
    expect(await screen.findByRole('heading', { name: aleppoAcGuide.title })).toBeVisible();
    expect(screen.getByText('Unsaved')).toBeVisible();
    expect(mock.history.put).toHaveLength(0);
    click('Article fields');
    expect(screen.getByLabelText('Arabic title')).toHaveValue(aleppoAcGuide.title);
    expect(screen.queryByText(button)).toBeNull();
    click('Save draft');
    expect(await screen.findByText('Draft saved.')).toBeVisible();
    expect(mock.history.put.map((req) => req.url)).toEqual([address]);
    expect(JSON.parse(mock.history.put[0].data)).toEqual({
      version: 0,
      title: aleppoAcGuide.title,
      summary: aleppoAcGuide.summary,
      body: aleppoAcGuide.body,
      category: 'maintenance',
      sponsor: null,
    });
    expect(mock.history.post).toHaveLength(0);
  });

  it('respects revised copies and never replaces an existing record with a template', async () => {
    const title = 'نسخة راجعها المحرر';
    mock.onGet(address).reply(200, { ...saved, slug: aleppoAcGuide.slug, title, version: 4 });
    open();
    click(button);
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.queryByText(aleppoAcGuide.title)).toBeNull();
    expect(screen.queryByText('Unsaved')).toBeNull();
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it.each([
    [503, {}],
    [200, saved],
    [200, {}],
  ])('never creates on an ambiguous lookup %i', async (status, data) => {
    mock.onGet(address).reply(status, data);
    open();
    click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not complete');
    expect(screen.queryByText(aleppoAcGuide.title)).toBeNull();
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });
});

describe('Resumable guide publication', () => {
  const publish = () => importGuide(draft, 'publish', new AbortController().signal);

  it.each([
    { slug: 'another-guide' },
    { title: 'عنوان آخر' },
    { summary: 'ملخص جديد' },
    { category: 'planning' },
    { body: 'نص مختلف' },
    { sponsored: true },
    { sponsor: { name: 'إعلان' } },
    { version: 4, live: false },
    { version: 2, stage: 'draft' },
    { version: 5, stage: 'review' },
    { live: true },
  ])('never overwrites or publishes a protected record %o', async (changes) => {
    mock.onGet(path).reply(200, { ...saved, ...changes });
    expect(await publish()).toBe('protected');
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(0);
  });

  it('resumes frozen reviews and leaves a live copy alone on repetition', async () => {
    mock.onGet(path).replyOnce(200, review).onGet(path).reply(200, published);
    mock.onPost(path + '/review').reply(201, published);
    expect(await publish()).toBe('published');
    expect(await publish()).toBe('live');
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(1);
    expect(mock.history.post[0].url).toBe(path + '/review');
  });

  it('verifies the frozen revision again before approving an exact draft', async () => {
    mock.onGet(path).reply(200, saved);
    mock.onPost(path + '/submit').reply(201, { ...review, body: 'تعديل' });
    expect(await publish()).toBe('protected');
    expect(mock.history.post.map(({ url }) => url)).toEqual([path + '/submit']);
    expect(mock.history.put).toHaveLength(0);
  });

  it('does not retry a concurrent edit or continue after a denied lookup', async () => {
    mock.onGet(path).replyOnce(200, saved).onGet(path).reply(403);
    mock.onPost(path + '/submit').reply(409);
    expect(await publish()).toBe('conflict');
    await expect(publish()).rejects.toMatchObject({ response: { status: 403 } });
    expect(mock.history.put).toHaveLength(0);
    expect(mock.history.post).toHaveLength(1);
  });

  it('does not publish after permission is lost during a request', async () => {
    const controller = new AbortController();
    mock.onGet(path).reply(200, saved);
    mock.onPost(path + '/submit').reply(() => {
      controller.abort();
      return [201, review];
    });
    await expect(importGuide(draft, 'publish', controller.signal)).rejects.toBeDefined();
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
  });
});
