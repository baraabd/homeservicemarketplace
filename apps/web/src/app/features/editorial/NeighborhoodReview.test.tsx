import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import EditorialDesk from './EditorialDesk';

const admin = vi.hoisted(() => ({
  id: 'editor',
  roles: ['admin'],
  status: 'ACTIVE',
  isPrimaryAdmin: true,
}));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: admin }) }));

const endpoint = '/v1/admin/neighborhoods';
const candidate = {
  id: 'page-1',
  path: '/cities/aleppo/neighborhoods/hamdaniya',
  titleAr: 'خدمات الحمدانية',
  contentAr: 'محتوى الدليل المحلي',
  descriptionAr: 'وصف الحي',
  requestMessageAr: 'نستقبل الطلبات قبل تأكيد التغطية.',
  updatedAt: '2026-12-01T10:00:00Z',
  isActive: true,
  isPublished: true,
  acceptsRequests: true,
  hasVerifiedCoverage: false,
  manualNoIndex: false,
  isIndexable: false,
  allowZeroProviderIndexing: false,
  reviewed: true,
  validContent: true,
  guidanceAr: 'تضاف أجرة الكشف إلى تكلفة القطع.',
  guidanceSource: 'دليل الأسعار',
  guidanceAt: '2026-11-03T00:00:00Z',
};
const postPath = endpoint + '/' + candidate.id + '/decision';
const heading = 'Neighborhood indexing';
const exception = 'Allow indexing without a verified provider';
const button = (name: string) => screen.getByRole('button', { name });
let mock: MockAdapter;
beforeEach(() => {
  admin.isPrimaryAdmin = true;
  window.localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
  mock.onGet('/v1/admin/editorial/articles').reply(200, { items: [], more: false });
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

async function selectPage() {
  open();
  expect(mock.history.get.some((r) => r.url === endpoint)).toBe(false);
  fireEvent.click(button(heading));
  const select = await screen.findByLabelText('Review a neighborhood page');
  fireEvent.change(select, { target: { value: candidate.id } });
  expect(screen.getByText(candidate.contentAr)).toBeVisible();
  return select;
}

describe('Neighborhood reviews', () => {
  it('does not expose the review desk or fetch the list for ordinary admins', () => {
    admin.isPrimaryAdmin = false;
    open();
    expect(screen.queryByRole('button', { name: heading })).toBeNull();
    expect(mock.history.get.some((r) => r.url === endpoint)).toBe(false);
  });

  it('approves content and grants an exception in separate, versioned decisions', async () => {
    const draft = { ...candidate, reviewed: false, updatedAt: '2026-10-01T12:00:00Z' };
    mock
      .onGet(endpoint)
      .replyOnce(200, { enabled: true, pages: [draft] })
      .onGet(endpoint)
      .replyOnce(200, { enabled: true, pages: [candidate] })
      .onGet(endpoint)
      .reply(200, {
        enabled: true,
        pages: [{ ...candidate, allowZeroProviderIndexing: true, isIndexable: true }],
      });
    mock.onPost(postPath).reply(200, {});
    await selectPage();
    expect(screen.getByText(candidate.guidanceAr)).toBeVisible();
    expect(screen.getByText(candidate.guidanceSource)).toBeVisible();
    expect(screen.queryByRole('button', { name: exception })).toBeNull();
    fireEvent.click(button('Approve local content'));
    expect(screen.getByRole('group', { name: 'Approve local content' })).toHaveFocus();
    expect(mock.history.post).toHaveLength(0);
    fireEvent.click(button('Confirm decision'));
    fireEvent.click(await screen.findByRole('button', { name: exception }));
    const input = screen.getByLabelText(/Reason for this exception/);
    fireEvent.change(input, { target: { value: '   short   ' } });
    expect(button('Confirm decision')).toBeDisabled();
    fireEvent.change(input, { target: { value: 'x'.repeat(351) } });
    expect(button('Confirm decision')).toBeDisabled();
    fireEvent.change(input, { target: { value: '  Local request coverage reviewed.  ' } });
    fireEvent.click(button('Confirm decision'));
    expect(await screen.findByText('Eligible for indexing')).toBeVisible();
    expect(mock.history.post.map((r) => JSON.parse(r.data))).toEqual([
      { updatedAt: draft.updatedAt, action: 'approve-content' },
      {
        updatedAt: candidate.updatedAt,
        action: 'allow-without-provider',
        reason: 'Local request coverage reviewed.',
      },
    ]);
  });

  it('never offers an exception on inactive, unpublished, paused, covered or generic pages', async () => {
    const pages = [
      { isActive: false },
      { isPublished: false, reviewed: false },
      { validContent: false, reviewed: false },
      { acceptsRequests: false },
      { hasVerifiedCoverage: true },
      { manualNoIndex: true },
      { requestMessageAr: '   ' },
    ].map((fields, index) => ({ ...candidate, ...fields, id: 'page-' + (index + 1) }));
    mock.onGet(endpoint).reply(200, { enabled: false, pages });
    const select = await selectPage();
    expect(screen.getByText('Neighborhood pages are disabled sitewide.')).toBeVisible();
    for (const { id } of pages) {
      fireEvent.change(select, { target: { value: id } });
      expect(screen.queryByRole('button', { name: exception })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Approve local content' })).toBeNull();
    }
    expect(mock.history.post).toHaveLength(0);
  });

  it.each([
    ['Pause indexing', 'hold', false],
    ['Lift indexing hold', 'release', true],
    ['Revoke exception', 'revoke-exception', false],
  ])(
    'sends %s only after confirmation and blocks stale retries',
    async (label, action, manualNoIndex) => {
      mock.onGet(endpoint).reply(200, {
        enabled: true,
        pages: [{ ...candidate, manualNoIndex, allowZeroProviderIndexing: true }],
      });
      mock.onPost(postPath).reply(409, {});
      await selectPage();
      fireEvent.click(button(label));
      fireEvent.click(button('Cancel'));
      expect(mock.history.post).toHaveLength(0);
      fireEvent.click(button(label));
      fireEvent.click(button('Confirm decision'));
      expect(await screen.findByRole('alert')).toHaveTextContent('This page changed');
      expect(screen.queryByRole('button', { name: label })).toBeNull();
      expect(mock.history.post.map((r) => JSON.parse(r.data))).toEqual([
        { updatedAt: candidate.updatedAt, action },
      ]);
      fireEvent.click(button('Reload pages'));
      await waitFor(() => expect(button(label)).toBeEnabled());
    },
  );

  it('localizes the panel and recovers when the list cannot load', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    mock
      .onGet(endpoint)
      .replyOnce(500, {})
      .onGet(endpoint)
      .reply(200, { enabled: true, pages: [] });
    open();
    fireEvent.click(button('فهرسة صفحات الأحياء'));
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تحميل صفحات الأحياء.');
    fireEvent.click(button('إعادة تحميل الصفحات'));
    expect(await screen.findByText('لا توجد صفحات أحياء بعد.')).toBeVisible();
  });
});
