import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { api } from '../../../lib/api';
import { LanguageProvider } from '../../i18n/LanguageContext';
import {
  overview,
  lead,
  eventItem,
  settings,
  funnels,
  searchReport,
} from '../../../test-support/tracking-reports';
import TrackingCenter from './TrackingCenter';
import { readFilters } from './tracking-filters';

const actor = vi.hoisted(() => ({ id: 'admin-test', roles: ['admin'] }));
vi.mock('../../../lib/auth-provider', () => ({ useAuth: () => ({ user: actor }) }));
const path = '/v1/admin/tracking';
let mock: MockAdapter;
function Location() {
  const { search } = useLocation();
  return <output data-testid="url">{search}</output>;
}
function open(search = '') {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/tracking' + search]}>
        <LanguageProvider>
          <TrackingCenter />
          <Location />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  actor.roles = ['admin'];
  window.localStorage.setItem('hsm.lang', 'en');
  mock = new MockAdapter(api);
  mock.onGet(path + '/overview').reply(200, overview);
  mock.onGet(path + '/funnels').reply(200, funnels);
  mock.onGet(path + '/leads').reply(200, { items: [lead], nextCursor: null });
  mock.onGet(path + '/leads/' + lead.id).reply(200, lead);
  mock.onGet(path + '/config').reply(200, settings);
  mock.onGet(path + '/events').reply(200, { items: [eventItem], nextCursor: '5688:event-1' });
});
afterEach(() => mock.restore());

describe('Tracking workspace', () => {
  it('uses inclusive UTC calendar dates and rejects excessive or reversed ranges', () => {
    const now = new Date('2027-01-01T22:30:00Z');
    const parse = (search: string) => readFilters(new URLSearchParams(search), now);
    expect(parse('').common).toMatchObject({
      from: '2026-12-26',
      to: '2027-01-01',
      compare: 'true',
    });
    expect(parse('range=custom&from=2024-01-01&to=2025-01-01').valid).toBe(false);
    expect(parse('range=custom&from=2026-01-01&to=2025-01-01').valid).toBe(false);
  });
  it('does not request protected data without the administrator role', () => {
    actor.roles = ['provider'];
    open();
    expect(screen.getByRole('alert')).toHaveTextContent('Administrator access required');
    expect(mock.history.get).toHaveLength(0);
  });
  it('hides the reports on a denied overview', async () => {
    mock.onGet(path + '/overview').reply(403);
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Access denied');
    expect(screen.queryByTestId('metric-visits')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
  });
  it('renders all metrics and applies an instant filter while retaining the date selection', async () => {
    open('?range=30');
    expect(await screen.findByTestId('metric-visits')).toHaveTextContent('27');
    expect(screen.getAllByTestId(/^metric-/)).toHaveLength(8);
    expect(await screen.findAllByText('Median 11 s')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Platform'), { target: { value: 'ios' } });
    await waitFor(() =>
      expect(
        mock.history.get.some(
          (req) => req.url === path + '/overview' && req.params.platform === 'ios',
        ),
      ).toBe(true),
    );
    expect(screen.getByTestId('url')).toHaveTextContent('range=30&platform=ios');
  });
  it('inspects protected error details and sends only follow-up changes', async () => {
    mock.onPatch(path + '/leads/' + lead.id).reply(200, { id: lead.id });
    open('?tab=recovery');
    fireEvent.click(await screen.findByText(lead.contactMasked));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText('/provider/onboarding')).toBeVisible();
    expect(dialog.getByText('Document issue')).toBeVisible();
    await dialog.findByLabelText('Follow-up status');
    fireEvent.change(dialog.getByLabelText('Follow-up status'), { target: { value: 'abandoned' } });
    fireEvent.change(dialog.getByLabelText('Internal notes'), {
      target: { value: 'Retry tomorrow' },
    });
    fireEvent.click(dialog.getByText('Assign to me'));
    fireEvent.click(dialog.getByText('Save follow-up'));
    expect(await dialog.findByText('Follow-up saved')).toBeVisible();
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({
      status: 'abandoned',
      assignedAgentId: actor.id,
      adminNotes: 'Retry tomorrow',
    });
  });
  it('prevents write actions when the operator can only read', async () => {
    mock.onGet(path + '/overview').reply(200, { ...overview, canManage: false });
    open('?tab=recovery');
    fireEvent.click(await screen.findByText(lead.contactMasked));
    await screen.findByText('/provider/onboarding');
    expect(screen.queryByText('Save follow-up')).toBeNull();
  });
  it('inspects the safe JSON projection and continues with a keyset cursor', async () => {
    open('?tab=events');
    fireEvent.click(await screen.findByText('Registration error'));
    expect(screen.getByRole('dialog')).toHaveTextContent('document_upload_failed');
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() =>
      expect(mock.history.get.some((req) => req.params.cursor === '5688:event-1')).toBe(true),
    );
  });
  it('validates interdependent rule thresholds and posts no health fields', async () => {
    mock.onPut(path + '/config').reply(200, { id: 'default' });
    open('?tab=rules');
    await screen.findByTestId('metric-visits');
    const pages = await screen.findByLabelText('Unique pages');
    fireEvent.change(pages, { target: { value: '2' } });
    fireEvent.click(screen.getByText('Save rules'));
    expect(screen.getByRole('alert')).toHaveTextContent('Unique pages must cover');
    expect(mock.history.put).toHaveLength(0);
    fireEvent.change(pages, { target: { value: '6' } });
    fireEvent.click(screen.getByText('Save rules'));
    expect(await screen.findByText('Rules saved')).toBeVisible();
    const body = JSON.parse(mock.history.put[0].data);
    expect(body.fullSiteMinPages).toBe(6);
    expect(body).not.toHaveProperty('health');
    expect(body).not.toHaveProperty('updatedAt');
  });
});

describe('Campaign links and exports', () => {
  it('creates a relative destination and toggles the link by its server ID', async () => {
    const link = {
      id: 'link-1',
      slug: 'test-link',
      name: 'Test',
      channel: 'social',
      campaign: 'Winter',
      destinationUrl: '/explore/pro',
      appDeepLink: '/signup',
    };
    mock.onGet(path + '/links').reply(200, {
      items: [
        {
          ...link,
          isActive: true,
          clicks: 20,
          visits: 15,
          fullSiteBrowsers: 5,
          installs: 2,
          signups: 1,
          conversionPercent: 5,
        },
      ],
      nextCursor: null,
    });
    mock.onPost(path + '/links').reply(201, { id: link.id });
    mock.onPatch(path + '/links/' + link.id).reply(200, { id: link.id });
    open('?tab=links');
    await screen.findByText(/\/r\/provider\/test-link/);
    fireEvent.click(await screen.findByText('Create link'));
    const dialog = within(screen.getByRole('dialog'));
    for (const [field, value] of [
      ['Link name', link.name],
      ['Slug', link.slug],
      ['Channel', link.channel],
      ['Campaign name', link.campaign],
      ['Web destination', link.destinationUrl],
      ['App destination', link.appDeepLink],
    ]) {
      fireEvent.change(dialog.getByLabelText(field), { target: { value } });
    }
    fireEvent.click(dialog.getByText('Create link'));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data)).toEqual({
      name: link.name,
      slug: link.slug,
      channel: link.channel,
      campaign: link.campaign,
      destinationUrl: link.destinationUrl,
      appDeepLink: link.appDeepLink,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByText('Pause'));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0].data)).toEqual({ isActive: false });
  });
  it('exports matching events from the first page with no lead filters or cursor', async () => {
    mock.onGet(path + '/events/export').reply(403);
    open('?tab=events&platform=web&category=error&cursor=1:event&status=needs_help');
    await screen.findByTestId('metric-visits');
    fireEvent.click(screen.getByText('Events CSV'));
    await screen.findByText('Access denied. Check your permissions.');
    const req = mock.history.get.find((row) => row.url === path + '/events/export');
    expect(req?.params).toMatchObject({ platform: 'web', category: 'error' });
    expect(req?.params).not.toHaveProperty('cursor');
    expect(req?.params).not.toHaveProperty('status');
  });
});

describe('Google Search performance', () => {
  const endpoint = path + '/search-console';
  it('does not request search data for non-admin deep links', () => {
    actor.roles = ['provider'];
    open('?report=seo');
    expect(screen.getByRole('alert')).toHaveTextContent('Administrator access required');
    expect(mock.history.get).toHaveLength(0);
  });
  it('switches reports without forwarding filters or live polling to Google', async () => {
    mock.onGet(endpoint).reply(200, searchReport);
    open('?tab=events&platform=ios&cursor=1:event');
    await screen.findByTestId('metric-visits');
    expect(mock.history.get.some((req) => req.url === endpoint)).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: 'Google Search (SEO)' }));
    expect(await screen.findByText('بأمرك سوريا')).toBeVisible();
    expect(mock.history.get.filter((req) => req.url === endpoint).map((req) => req.params)).toEqual(
      [{}],
    );
    expect(screen.queryByText('First page')).toBeNull();
    expect(screen.queryByTestId('metric-visits')).toBeNull();
    expect(screen.getByText('5%')).toBeVisible();
    expect(screen.getByText('2%')).toBeVisible();
    expect(screen.getByText('6.25%')).toBeVisible();
    expect(screen.getByText('2026-11-30 – 2026-12-27')).toBeVisible();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Countries' }), { button: 0 });
    expect(await screen.findByText('Syria (SYR)')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: 'Site and app visits' }));
    expect(await screen.findByLabelText('Platform')).toHaveValue('ios');
    expect(screen.getByTestId('url')).toHaveTextContent(
      '?tab=events&platform=ios&cursor=1%3Aevent',
    );
  });
  it('distinguishes setup, a connected empty site and an unavailable AI report', async () => {
    mock.onGet(endpoint).replyOnce(200, { status: 'not_configured' });
    mock.onGet(endpoint).replyOnce(200, { ...searchReport, totals: null });
    mock.onGet(endpoint).reply(200, { ...searchReport, aiTotals: undefined, brandQueries: [] });
    open('?report=seo&range=custom&from=2026-10-25&to=2025-01-01');
    expect(await screen.findByText('Search Console is not connected yet.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Search Console' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
    expect(screen.queryByText('Clicks')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText(/Google returned no data/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText(/AI breakdown is temporarily unavailable/)).toBeVisible();
    expect(screen.getByText('No rows reported for this group.')).toBeVisible();
    expect(mock.history.get.every((req) => req.url === endpoint)).toBe(true);
  });
  it('identifies an unclicked brand query without treating a missing AI row as zero', async () => {
    mock.onGet(endpoint).reply(200, {
      ...searchReport,
      aiTotals: null,
      brandQueries: [
        ...searchReport.brandQueries,
        { key: 'بامرك', clicks: 0, impressions: 4, ctr: 0, position: 14 },
      ],
    });
    open('?report=seo');
    expect(await screen.findByText(/No clicks yet for/)).toHaveTextContent('بامرك');
    expect(screen.getByText('Google reported no AI data for these dates.')).toBeVisible();
    fireEvent.click(screen.getByText('How to check indexing and AI visibility'));
    expect(screen.getByRole('link', { name: 'bamrak.com/sitemap.xml' })).toHaveAttribute(
      'href',
      'https://bamrak.com/sitemap.xml',
    );
  });
  it('handles Arabic access errors without showing raw server details or old metrics', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    mock.onGet(endpoint).replyOnce(200, searchReport);
    mock.onGet(endpoint).reply(403, { message: 'Restricted server detail' });
    open('?report=seo');
    expect(await screen.findByText('بأمرك سوريا')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('لا تملك صلاحية');
    expect(screen.queryByText('بأمرك سوريا')).toBeNull();
    expect(screen.queryByText('Restricted server detail')).toBeNull();
  });
});
