import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import Catalog from './Catalog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem('hsm.lang');
});

it('paginates, creates, renames, pauses and archives using stable ids', async () => {
  localStorage.setItem('hsm.lang', 'en');
  const mock = new MockAdapter(api);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const path = '/v1/admin/catalog/categories';
  const roots = Array.from({ length: 11 }, (_, i) => ({
    id: String(i),
    slug: 'job-' + i,
    labelAr: 'مهنة ' + i,
    labelEn: 'Job ' + i,
    isLeaf: true,
    isActive: true,
    children: [],
  }));
  mock.onGet(path).reply(() => [200, { roots }]);
  mock.onPost(path).reply((config) => {
    roots.push({ ...JSON.parse(config.data), id: 'special', children: [], isActive: true });
    return [201, {}];
  });
  mock.onPatch(path + '/special').reply((config) => {
    Object.assign(roots[11], JSON.parse(config.data));
    return [200, {}];
  });
  mock.onPost(path + '/special/archive').reply(() => {
    roots.pop();
    return [200, {}];
  });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const fill = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  try {
    render(
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <Catalog />
        </LanguageProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findAllByRole('article')).toHaveLength(10);
    click('Page 2');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    click('+ Add service');
    fill('العربية', 'ترميم');
    fill('English', 'Repairs');
    fill('Permanent URL slug', 'repair-work');
    click('Save');
    await screen.findByText('Repairs');
    fill('Search', 'repair-work');
    click('Edit');
    fill('English', 'Renamed');
    click('Save');
    await screen.findByText('Renamed');
    click('Pause');
    await screen.findByRole('button', { name: 'Resume' });
    click('Resume');
    await screen.findByRole('button', { name: 'Pause' });
    vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
    click('Delete');
    expect(mock.history.post).toHaveLength(1);
    click('Delete');
    await waitFor(() => expect(screen.queryByText('Renamed')).toBeNull());
    expect(mock.history.post[1].url).toBe(path + '/special/archive');
  } finally {
    mock.restore();
    client.clear();
  }
});
