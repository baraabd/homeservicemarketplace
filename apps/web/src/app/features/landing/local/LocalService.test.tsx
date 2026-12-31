import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { fireEvent, render, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../../lib/api';
import { LanguageProvider } from '../../../i18n/LanguageContext';
import { createRequestEntryChannel, RequestEntryContext } from '../request-entry';
import { localPages } from './content';
import { LocalService } from './LocalService';

const auth = vi.hoisted(() => ({ user: null as { id: string; roles: string[] } | null }));
vi.mock('../../../../lib/auth-provider', () => ({ useAuth: () => auth }));

describe('Local guide inventory', () => {
  it('only links curated city and specialty combinations in both languages', () => {
    const arabic = localPages(true);
    const english = localPages(false);
    expect(arabic.map((p) => p.path)).toEqual(english.map((p) => p.path));
    for (const pages of [arabic, english]) {
      const paths = new Set(pages.map((page) => page.path));
      expect(paths.size).toEqual(13);
      expect(new Set(pages.map((page) => page.title)).size).toEqual(paths.size);
      expect(new Set(pages.map((page) => page.sections[0].text)).size).toEqual(paths.size);
      for (const page of pages) {
        for (const link of page.links.filter(({ href }) => href.startsWith('/cities'))) {
          expect(paths.has(link.href)).toBe(true);
        }
        if (page.service) {
          expect(page.heading).toContain(page.city);
          expect(page.path.endsWith('/' + page.category)).toBe(true);
        }
      }
    }
    expect(arabic.find((p) => p.path === '/cities/hama')?.catalogCity).toBe('Ḩamāh');
    expect(arabic.find((p) => p.path === '/cities/tartus')?.catalogCity).toBe('Ţarţūs');
  });
});

const service = { id: 'ac', isLeaf: true, slug: 'ac-repair', labelAr: 'تكييف', labelEn: 'AC' };
function listing(handle: string, name: string, categoryId: string) {
  return {
    handle,
    specialties: [{ id: categoryId, label: categoryId }],
    profile: {
      displayName: name,
      initials: 'ح',
      area: { city: 'Aleppo' },
      about: {},
      standing: { verified: true, completedJobs: 0, reviewCount: 0, ratingAvg: 0 },
    },
  };
}

function show({ cityOnly = false, lang = 'ar' }: { cityOnly?: boolean; lang?: 'ar' | 'en' } = {}) {
  const channel = createRequestEntryChannel();
  const prepare = vi.spyOn(channel, 'prepare');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <LanguageProvider fallback={lang}>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <RequestEntryContext.Provider value={channel}>
            <LocalService
              city={lang === 'ar' ? 'حلب' : 'Aleppo'}
              catalogCity="Aleppo"
              category={cityOnly ? undefined : 'ac-repair'}
            />
          </RequestEntryContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>
    </LanguageProvider>,
  );
  return prepare;
}

describe('Local service requests', () => {
  let mock: MockAdapter;
  beforeEach(() => {
    auth.user = null;
    mock = new MockAdapter(api);
  });
  afterEach(() => mock.restore());

  it('starts a city request only for a selected live specialty and narrows the preview', async () => {
    mock.onGet('/v1/services').reply(200, {
      items: [service, { ...service, id: 'other', isLeaf: false, labelAr: 'فئة رئيسية' }],
    });
    mock.onGet('/v1/directory').reply(200, {
      items: [listing('one', 'جمال', 'ac'), listing('two', 'سامي', 'cleaning')],
      nextCursor: null,
    });
    const prepare = show({ cityOnly: true });
    const picker = await screen.findByRole('combobox', { name: 'ما الخدمة التي تحتاجها في حلب؟' });
    expect(screen.queryByRole('option', { name: 'فئة رئيسية' })).toBeNull();
    expect(await screen.findByRole('link', { name: /سامي/ })).toBeVisible();
    const request = screen.getByRole('button', { name: 'اطلب الخدمة' });
    expect(request).toBeDisabled();
    fireEvent.change(picker, { target: { value: 'ac' } });
    expect(screen.queryByRole('link', { name: /سامي/ })).toBeNull();
    expect(screen.getByRole('link', { name: /جمال/ })).toBeVisible();
    expect(request).toBeEnabled();
    fireEvent.click(request);
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'تكييف', categoryId: 'ac', notes: '' }),
    );
  });

  it('retains the city directory if the catalog fails and never launches a stale category', async () => {
    mock.onGet('/v1/services').reply(503);
    mock
      .onGet('/v1/directory')
      .reply(200, { items: [listing('two', 'Sam', 'cleaning')], nextCursor: null });
    const prepare = show({ cityOnly: true, lang: 'en' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load service.');
    expect(await screen.findByRole('link', { name: /Sam/ })).toHaveAttribute(
      'href',
      '/explore/directory/two?city=Aleppo',
    );
    expect(screen.queryByRole('button', { name: 'Request service' })).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('uses the work-area catalog name, shows only matching public specialties and starts the guest wizard', async () => {
    mock.onGet('/v1/services').reply(200, { items: [service] });
    mock.onGet('/v1/directory').reply(200, {
      items: [listing('one', 'جمال', 'ac'), listing('two', 'سامي', 'cleaning')],
      nextCursor: null,
    });
    const prepare = show();
    expect(await screen.findByRole('link', { name: /جمال/ })).toHaveAttribute(
      'href',
      '/explore/directory/one?city=Aleppo',
    );
    expect(screen.queryByText('سامي')).not.toBeInTheDocument();
    expect(mock.history.get[1]).toMatchObject({
      withCredentials: false,
      params: { group: 'craftsmen', locale: 'ar', city: 'Aleppo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'اطلب الخدمة' }));
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'تكييف', categoryId: 'ac', notes: '' }),
    );
  });

  it('keeps the city directory reachable when only other specialties appear on the first page', async () => {
    mock.onGet('/v1/services').reply(200, { items: [service] });
    mock.onGet('/v1/directory').reply(200, {
      items: [listing('one', 'سامي', 'cleaning')],
      nextCursor: 'next',
    });
    show();
    expect(await screen.findByText(/لا تظهر ملفات لهذا التخصص/)).toBeInTheDocument();
    expect(screen.queryByText('سامي')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'كل التخصصات في حلب' })).toHaveAttribute(
      'href',
      '/explore/directory?city=Aleppo',
    );
  });

  it('does not open a request for a category that stopped being selectable', async () => {
    mock.onGet('/v1/services').reply(200, { items: [{ ...service, isLeaf: false }] });
    show();
    expect(await screen.findByText(/غير متاحة للطلب/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'اطلب الخدمة' })).not.toBeInTheDocument();
    expect(mock.history.get).toHaveLength(1);
  });

  it('disables the request action for a technical account and distinguishes directory failure from no profiles', async () => {
    auth.user = { id: 'tech', roles: ['technical'] };
    mock.onGet('/v1/services').reply(200, { items: [service] });
    mock.onGet('/v1/me/directory').reply(503);
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تحميل ملفات المهنيين.');
    expect(screen.getByRole('button', { name: 'اطلب الخدمة' })).toBeDisabled();
    expect(screen.queryByText(/لا تظهر ملفات/)).not.toBeInTheDocument();
  });
});
