import { heroSizes, heroSrcSet } from './src/app/features/landing/hero-image';
import { appGuides } from './src/app/features/landing/app-guides';
import type { Plugin } from 'vite';
import { SERVICE_SPECIALTIES } from '../../packages/contracts/src/service-catalog';
import { informationPages } from './src/app/features/landing/information';
import { localPages } from './src/app/features/landing/local/content';
import {
  SITE,
  homeCopy,
  searchHead,
  type SearchPage,
} from './src/app/features/landing/search-identity';
import {
  calculatorGuide,
  calculators,
  toolsGuide,
} from './src/app/features/landing/calculators/catalog';
import { hasGuide, serviceGuide } from './src/app/features/landing/service-guides';

export function publicPages(): SearchPage[] {
  const services = SERVICE_SPECIALTIES.filter((row) => hasGuide(row.slug)).map((row) =>
    serviceGuide(row.slug, row.labelAr, true),
  );
  const copy = homeCopy(true);
  const home: SearchPage = {
    path: '/',
    ...copy,
    sections: [
      { heading: 'كيف يعمل بأمرك؟', text: copy.intro },
      {
        heading: 'كيف أطلب خدمة؟',
        text: 'اختر الخدمة وأضف التفاصيل والصور والموقع. أكّد حسابك عند الإرسال. قارن عروض المهنيين وأعمالهم وتقييماتهم، ثم تابع الحجز من حسابك.',
      },
    ],
    links: [
      ...services.map((page) => ({ href: page.path, label: page.heading })),
      { href: '/cities', label: 'دليل المدن' },
      { href: '/tools', label: 'حاسبات منزلية مجانية' },
      ...[...appGuides(true), ...informationPages(true)].map((page) => ({
        href: page.path,
        label: page.heading,
      })),
    ],
  };
  return [
    home,
    ...services,
    ...localPages(true),
    ...appGuides(true),
    ...informationPages(true),
    toolsGuide(true),
    ...calculators.map((spec) => calculatorGuide(spec, true)),
  ];
}

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function publicHtml(template: string, page: SearchPage, origin: string) {
  const head = searchHead(page, true, origin);
  const tags = [
    ...(page.path === '/'
      ? [
          '<link rel="preload" as="image" fetchpriority="high" imagesrcset="' +
            escape(heroSrcSet) +
            '" imagesizes="' +
            escape(heroSizes) +
            '">',
        ]
      : []),
    '<link data-bamrak-head rel="canonical" href="' + escape(head.url) + '">',
    ...Object.entries(head.meta).map(
      ([name, value]) =>
        '<meta data-bamrak-head ' +
        (name.startsWith('og:') ? 'property' : 'name') +
        '="' +
        name +
        '" content="' +
        escape(value) +
        '">',
    ),
    '<script data-bamrak-head type="application/ld+json">' + head.json + '</script>',
  ].join('\n');
  const body = [
    '<article dir="rtl" lang="ar" style="max-width:54rem;margin:auto;padding:2rem;font:1rem/1.8 system-ui;color:#122a4e">',
    '<a href="/"><img src="/bamrak/mark.svg" width="56" height="56" alt="بأمرك"></a>',
    '<h1>' + escape(page.heading) + '</h1><p>' + escape(page.description) + '</p>',
    ...page.sections.map((s) => '<h2>' + escape(s.heading) + '</h2><p>' + escape(s.text) + '</p>'),
    '<nav style="display:flex;flex-wrap:wrap;gap:1rem">',
    ...(page.path === '/cities/aleppo'
      ? ['<a href="/cities/aleppo/neighborhoods">دليل أحياء حلب</a>']
      : []),
    ...(page.path === '/guides' ? ['<a href="/guides-archive">فهرس جميع المقالات</a>'] : []),
    ...page.links.map((l) => '<a href="' + escape(l.href) + '">' + escape(l.label) + '</a>'),
    '</nav></article>',
  ].join('\n');
  const html = template
    .replace(/<html lang="[^"]+">/, '<html lang="ar" dir="rtl">')
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + escape(page.title) + '</title>')
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
      () => '<meta name="description" content="' + escape(page.description) + '">\n' + tags,
    )
    .replace('<div id="root">', () => '<div id="root">' + body)
    .replace('margin: 20vh auto', 'margin: 0 auto');
  if (
    !html.includes(body) ||
    !html.includes(tags) ||
    !html.includes('<title>' + escape(page.title) + '</title>')
  )
    throw new Error('Public template incompatible with search renderer');
  return html;
}

export function searchAssets(template: string, origin = SITE) {
  const files: Record<string, string> = { 'app.html': template };
  const urls: string[] = [];
  for (const page of publicPages()) {
    if (!/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(page.path))
      throw new Error('Invalid public path');
    const file = (page.path === '/' ? 'index' : page.path.slice(1)) + '.html';
    if (files[file]) throw new Error('Duplicate public page ' + file);
    files[file] = publicHtml(template, page, origin);
    urls.push('<url><loc>' + escape(origin + page.path) + '</loc></url>');
  }
  files['sitemap.xml'] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
  files['robots.txt'] = [
    'User-agent: *',
    'Allow: /',
    ...['sitemap.xml', 'sitemap-guides.xml', 'sitemap-professionals.xml'].map(
      (name) => 'Sitemap: ' + origin + '/' + name,
    ),
    '',
  ].join('\n');
  return files;
}

// Work from the final Vite document so every route has the exact same public
// CSP, content-hashed scripts and startup recovery controls as the app shell.
export function searchBuild(origin = SITE): Plugin {
  return {
    name: 'bamrak-public-search',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const index = bundle['index.html'];
        if (!index || index.type !== 'asset' || typeof index.source !== 'string')
          throw new Error('Missing HTML shell');
        for (const [fileName, source] of Object.entries(searchAssets(index.source, origin))) {
          if (fileName === 'index.html') index.source = source;
          else this.emitFile({ type: 'asset', fileName, source });
        }
      },
    },
  };
}
