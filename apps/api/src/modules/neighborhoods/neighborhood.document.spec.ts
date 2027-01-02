import { createHash } from 'node:crypto';
import type { NeighborhoodDocument } from './neighborhood.contract';
import {
  neighborhoodCsp,
  renderNeighborhoodDirectory,
  renderNeighborhoodDocument,
} from './neighborhood.document';

const base = '/cities/aleppo/neighborhoods';
const path = base + '/hamdaniya';
const site = 'https://bamrak.com';
const page: NeighborhoodDocument = {
  cityAr: 'حلب',
  citySlug: 'aleppo',
  neighborhoodAr: 'الحمدانية',
  neighborhoodSlug: 'hamdaniya',
  serviceSlug: 'electrical',
  serviceAr: 'الكهرباء',
  titleAr: 'خدمات الكهرباء في الحمدانية',
  descriptionAr: 'كيف تصف العطل وتحدّد نطاق العمل قبل طلب كهربائي في الحمدانية بحلب؟',
  contentAr: 'اذكر عدد الغرف المتأثرة بالعطل.\r\n\r\nحدّد وقت الزيارة المناسب لك.',
  guidance: {
    text: 'تختلف أجرة الكشف عن تكلفة القطع.',
    source: 'دليل الأسعار',
    date: '2026-12-01T10:00:00Z',
  },
  requestMessageAr: null,
  requestHref: '/r/customer/neighborhood/aleppo/hamdaniya/electrical',
  hasVerifiedCoverage: true,
  canonical: site + path + '/electrical',
  isIndexable: true,
  updated: '2026-12-04T10:00:00Z',
  neighbors: [{ href: base + '/salah-al-din', label: 'صلاح الدين' }],
  services: [{ href: path + '/cleaning', label: 'تنظيف المنزل' }],
  guides: [{ href: '/guides/compare-offers', label: 'كيف أقارن بين العروض؟' }],
  overviewHref: path,
  directoryHref: base,
};

function data(html: string, type: string): unknown {
  const block = html.split('type="application/' + type + '">')[1]?.split('</script>')[0];
  if (!block) throw new Error('Missing ' + type);
  return JSON.parse(block);
}

describe('Neighborhood public HTML', () => {
  it('renders the service and its contextual request and discovery links without JavaScript', () => {
    const html = renderNeighborhoodDocument(page);
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('<link rel="canonical" href="' + page.canonical + '">');
    expect(html).toContain('<meta name="robots" content="index, follow">');
    expect(html).toContain('<h1>' + page.titleAr + '</h1>');
    expect(html).toContain(
      '<p>اذكر عدد الغرف المتأثرة بالعطل.</p><p>حدّد وقت الزيارة المناسب لك.</p>',
    );
    expect(html).toContain('تكلفة استرشادية');
    expect(html).toContain('دليل الأسعار');
    expect(html).toContain('<time datetime="2026-12-01T10:00:00Z">');
    expect(html).toContain('يوجد مهني معتمد');
    expect(html).toContain('أحياء أخرى في حلب');
    expect(html).toContain('class="cta" href="' + page.requestHref + '"');
    for (const { href, label } of [...page.services, ...page.neighbors, ...page.guides]) {
      expect(html).toContain('<a href="' + href + '">' + label + '</a>');
    }
    expect(data(html, 'json')).toEqual(page);
    expect(data(html, 'ld+json')).toMatchObject({
      url: page.canonical,
      mainEntity: {
        '@type': 'Service',
        areaServed: { name: page.neighborhoodAr, containedInPlace: { name: page.cityAr } },
      },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: expect.arrayContaining([
          expect.objectContaining({ item: site + path }),
          expect.objectContaining({ item: page.canonical }),
        ]),
      },
    });
  });

  it('omits unsupported claims and empty sections for a request-only neighborhood', () => {
    const html = renderNeighborhoodDocument({
      ...page,
      canonical: site + path,
      serviceSlug: null,
      serviceAr: null,
      overviewHref: null,
      requestHref: '/r/customer/neighborhood/aleppo/hamdaniya',
      requestMessageAr: 'سنستقبل الطلب ونتحقق من توفر مهنيّ.',
      isIndexable: false,
      hasVerifiedCoverage: false,
      guidance: null,
      neighbors: [],
      services: [],
      guides: [],
    });
    expect(html).toContain('content="noindex, follow"');
    expect(html).toContain('سنستقبل الطلب ونتحقق من توفر مهنيّ.');
    expect(html).not.toMatch(
      /يوجد مهني معتمد|تكلفة استرشادية|class="links"|areaServed|aggregateRating|LocalBusiness/u,
    );
    expect(data(html, 'ld+json')).toMatchObject({ '@type': 'CollectionPage' });
  });

  it('omits the request button and booking advice when requests are paused', () => {
    const html = renderNeighborhoodDocument({
      ...page,
      isIndexable: false,
      requestHref: null,
      hasVerifiedCoverage: false,
    });
    expect(html).toContain('استقبال الطلبات متوقف');
    expect(html).not.toMatch(/class="cta"|class="faq"|areaServed/u);
  });

  it('lists neighborhoods on a crawlable noindex directory', () => {
    const html = renderNeighborhoodDirectory({
      cityAr: page.cityAr,
      citySlug: page.citySlug,
      canonical: site + base,
      links: [{ href: path, label: page.neighborhoodAr }],
    });
    expect(html).toContain('content="noindex, follow"');
    expect(html).toContain('<a href="' + path + '">الحمدانية</a>');
    expect(html).not.toContain('class="cta"');
    expect(data(html, 'ld+json')).toMatchObject({ '@type': 'CollectionPage', url: site + base });
  });

  it('binds CSP to the emitted stylesheet and round-trips untrusted text only as data', () => {
    const attack = '"</script><img src=x onerror=alert(1)>&\u2028\u2029!';
    const html = renderNeighborhoodDocument({ ...page, titleAr: attack, contentAr: attack });
    const style = html.split('<style>')[1]!.split('</style>')[0]!;
    const digest = createHash('sha256').update(style).digest('base64');
    expect(neighborhoodCsp).toContain("script-src 'none'");
    expect(neighborhoodCsp).toContain("style-src 'sha256-" + digest + "'");
    expect(html.match(/<script\b/gu)).toHaveLength(2);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&quot;&lt;/script&gt;&lt;img');
    expect(html).toContain('<script id="bamrak-seo-data" type="application/json">');
    expect(data(html, 'json')).toMatchObject({ titleAr: attack, contentAr: attack });
    expect(data(html, 'ld+json')).toMatchObject({ name: attack });
  });

  it('rejects private keys and non-local URLs before serializing either document', () => {
    const extra = { ...page, providerId: 'private' };
    expect(() => renderNeighborhoodDocument(extra)).toThrow();
    expect(() => renderNeighborhoodDocument({ ...page, requestHref: '//evil.test' })).toThrow();
    expect(() =>
      renderNeighborhoodDirectory({
        cityAr: page.cityAr,
        citySlug: page.citySlug,
        canonical: site + base,
        links: [{ href: 'javascript:alert(1)', label: page.neighborhoodAr }],
      }),
    ).toThrow();
  });
});
