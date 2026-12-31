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

describe('Search Console comparison and coverage', () => {
  const endpoint = path + '/search-console';
  const previous = { clicks: 20, impressions: 300, ctr: 0.0667, position: 11 };
  const current = searchReport.totals;
  const dates = { previousStart: '2026-11-02', previousEnd: '2026-11-29' };
  const insights = {
    ...dates,
    homeUrl: 'https://bamrak.com/',
    failures: {},
    site: { previous, current },
    syriaMobile: { previous: { ...previous, impressions: 220 }, current },
    sitemap: { state: 'processed', errors: 0, warnings: 2, lastDownloaded: '2026-12-29T18:12:00Z' },
    home: { verdict: 'PASS', canonicalMatches: false },
    syriaQueries: [
      { query: 'كهربائي في دمشق', previous: { ...previous, position: 3 }, current },
      { query: 'فني تكييف في حلب', previous: null, current: null },
    ],
  };
  it('shows a Syrian brand comparison separately from global top queries and site totals', async () => {
    const syriaBrand = {
      previous,
      current: { clicks: 4, impressions: 120, ctr: 0.0333, position: 3.8 },
    };
    mock.onGet(endpoint).reply(200, {
      ...searchReport,
      insights: { ...insights, syriaBrand },
    });
    open('?report=seo');
    const card = await screen.findByRole('region', { name: 'Brand searches in Syria' });
    expect(within(card).getByText('3.8')).toBeVisible();
    expect(within(card).getByText('120')).toBeVisible();
    expect(within(card).getByText('Improved')).toBeVisible();
    expect(within(card).getByText(/similar name/)).toBeVisible();
    expect(screen.getByText(/Brand searches in Syria lost at least 30%/)).toBeVisible();
    expect(screen.getByText(/All countries and devices, up to 10/)).toBeVisible();
    expect(screen.getByText('بأمرك سوريا')).toBeVisible();
    expect(screen.getByText(/no separate average position/)).toBeVisible();
  });
  it('does not present a missing position as rank zero or an unavailable brand filter as an empty result', async () => {
    const empty = { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    mock.onGet(endpoint).reply(200, {
      ...searchReport,
      brandQueries: [],
      brandQueriesIssue: 'rate_limited',
      insights: {
        ...insights,
        syriaMobile: { previous, current: empty },
        failures: { syriaBrand: 'rate_limited' },
      },
    });
    open('?report=seo');
    const segment = await screen.findByRole('region', { name: 'Mobile in Syria' });
    expect(within(segment).getByText('—')).toBeVisible();
    expect(within(segment).queryByText('Improved')).toBeNull();
    expect(screen.getByText(/Brand queries are temporarily unavailable/)).toBeVisible();
    expect(screen.getByText(/Brand searches in Syria reached the Google quota/)).toBeVisible();
    expect(screen.queryByText('No rows reported for this group.')).toBeNull();
  });
  it('distinguishes ranking improvement from declining traffic and warns about canonical mismatch', async () => {
    mock.onGet(endpoint).reply(200, { ...searchReport, insights });
    open('?report=seo');
    expect(await screen.findByText('2026-11-02 – 2026-11-29')).toBeVisible();
    expect(screen.getAllByText('Improved')).toHaveLength(2);
    expect(screen.getByText(/Overall lost at least 30%/)).toBeVisible();
    expect(screen.getByText(/Mobile in Syria lost at least 25%/)).toBeVisible();
    expect(screen.getByText(/Google selected a different canonical/)).toBeVisible();
    expect(screen.getByText(/Average position fell/)).toHaveTextContent('كهربائي في دمشق');
    fireEvent.click(screen.getByText(/Tracked queries in Syria/));
    const row = screen.getByRole('row', { name: /فني تكييف في حلب/ });
    expect(within(row).getAllByText('—')).toHaveLength(4);
  });
  it('suppresses change alerts for sparse samples and reports partial outages separately in Arabic', async () => {
    window.localStorage.setItem('hsm.lang', 'ar');
    const small = { clicks: 1, impressions: 8, ctr: 0.125, position: 2 };
    const zero = { clicks: 0, impressions: 4, ctr: 0, position: 30 };
    mock.onGet(endpoint).reply(200, {
      ...searchReport,
      totals: zero,
      insights: {
        ...dates,
        homeUrl: 'https://bamrak.com/',
        site: { previous: small, current: zero },
        failures: { home: 'access_denied', syriaMobile: 'rate_limited' },
        syriaQueries: [{ query: 'نجار في اللاذقية', previous: small, current: zero }],
        sitemap: { state: 'not_listed' },
      },
    });
    open('?report=seo');
    expect(await screen.findByText(/لم يُعثر على خريطة/)).toBeVisible();
    expect(screen.getByText(/راجع أذونات الموقع/)).toBeVisible();
    expect(screen.getByText(/حد طلبات Google/)).toBeVisible();
    expect(screen.queryByText('تغيّرات تستحق المراجعة')).toBeNull();
    expect(screen.getByText('بأمرك سوريا')).toBeVisible();
  });
  it('shows the saved inspection even when no metric rows are returned', async () => {
    mock.onGet(endpoint).reply(200, {
      ...searchReport,
      totals: null,
      insights: {
        ...dates,
        homeUrl: 'https://bamrak.com/',
        failures: {},
        home: { verdict: 'NEUTRAL' },
        sitemap: { state: 'pending' },
        site: { current: null, previous },
      },
    });
    open('?report=seo');
    expect(await screen.findByText('Processing')).toBeVisible();
    expect(screen.getByText('Excluded')).toBeVisible();
    expect(screen.getByText(/Google returned no data/)).toBeVisible();
    expect(screen.queryByText('Changes to review')).toBeNull();
  });
});

it('builds a tagged link and saves the calendar internally without calling Google or a social network', async () => {
  mock.onGet(path + '/organic-posts').reply(200, { items: [], canManage: true });
  mock.onPut(path + '/organic-posts').reply(200, {});
  open('?report=campaigns');
  const link = await screen.findByLabelText('Campaign link');
  expect(link).toHaveValue(
    'https://bamrak.com/cities/damascus/electrical?utm_source=facebook&utm_medium=organic_social&utm_campaign=bamrak_w01',
  );
  fireEvent.change(screen.getByLabelText('Planned day'), { target: { value: '2027-01-04' } });
  fireEvent.click(screen.getByText('Save plan'));
  expect(await screen.findByText('Saved without publishing.')).toBeInTheDocument();
  expect(mock.history.put).toHaveLength(1);
  expect(JSON.parse(mock.history.put[0].data)).toMatchObject({
    week: 1,
    revision: 0,
    plannedDay: '2027-01-04',
    channel: 'facebook',
    stage: 'draft',
  });
  expect(mock.history.get.every((r) => r.url === path + '/organic-posts')).toBe(true);
  expect(mock.history.post).toHaveLength(0);
});
it('keeps the original calendar text editable after a concurrent update and blocks a stale retry', async () => {
  mock.onGet(path + '/organic-posts').reply(200, { items: [], canManage: true });
  mock.onPut(path + '/organic-posts').reply(409, {});
  open('?report=campaigns');
  fireEvent.change(await screen.findByLabelText('Planned day'), {
    target: { value: '2027-01-04' },
  });
  fireEvent.change(screen.getByLabelText('Post text'), {
    target: { value: 'Keep my local edits' },
  });
  fireEvent.click(screen.getByText('Save plan'));
  expect(await screen.findByText(/A newer copy/)).toBeInTheDocument();
  expect(screen.getByLabelText('Post text')).toHaveValue('Keep my local edits');
  expect(screen.getByText('Save plan')).toBeDisabled();
});
it('has no calendar write control in read-only mode', async () => {
  mock.onGet(path + '/organic-posts').reply(200, { items: [], canManage: false });
  open('?report=campaigns');
  expect(await screen.findByLabelText('Post text')).toBeDisabled();
  expect(screen.queryByText('Save plan')).toBeNull();
});
