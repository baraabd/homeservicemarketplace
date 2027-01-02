import { createHash } from 'node:crypto';
import { escapeHtml as escape } from '../../infrastructure/mail/templates/escape';
import {
  NeighborhoodDirectorySchema,
  NeighborhoodDocumentSchema,
  type NeighborhoodDirectory,
  type NeighborhoodDocument,
} from './neighborhood.contract';
import { neighborhoodStyles } from './neighborhood.styles';

const styleHash = createHash('sha256').update(neighborhoodStyles).digest('base64');
export const neighborhoodCsp = `default-src 'none'; script-src 'none'; img-src 'self' https://bamrak.com; style-src 'sha256-${styleHash}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;

type Link = NeighborhoodDirectory['links'][number];
type Page = NeighborhoodDocument | NeighborhoodDirectory;
const site = 'https://bamrak.com';
const dateFormat = new Intl.DateTimeFormat('ar-SY', {
  dateStyle: 'long',
  timeZone: 'Asia/Damascus',
});

// Both script blocks are inert data. Treat HTML delimiters as JSON escapes even in editor text.
function json(data: object) {
  return JSON.stringify(data).replace(
    /[<>&\u2028\u2029]/gu,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

function trail(page: Page): Link[] {
  const city = '/cities/' + page.citySlug;
  const items = [
    { href: '/', label: 'الرئيسية' },
    { href: '/cities', label: 'المدن' },
    { href: city, label: page.cityAr },
  ];
  if ('links' in page) return [...items, { href: page.canonical, label: 'الأحياء' }];
  if (page.directoryHref) items.push({ href: page.directoryHref, label: 'الأحياء' });
  if (page.serviceAr && page.overviewHref)
    items.push({ href: page.overviewHref, label: page.neighborhoodAr });
  items.push({ href: page.canonical, label: page.serviceAr ?? page.neighborhoodAr });
  return items;
}

function structuredData(page: Page, title: string, description: string, crumbs: Link[]) {
  const local = 'neighborhoodAr' in page ? page : null;
  const city = {
    '@type': 'City',
    name: page.cityAr,
    containedInPlace: { '@type': 'Country', name: 'سوريا' },
  };
  const place = local
    ? { '@type': 'Place', name: local.neighborhoodAr, containedInPlace: city }
    : city;
  return {
    '@context': 'https://schema.org',
    '@type': local?.serviceAr ? 'WebPage' : 'CollectionPage',
    name: title,
    description,
    url: page.canonical,
    inLanguage: 'ar-SY',
    spatialCoverage: place,
    dateModified: local?.updated,
    mainEntity: local?.serviceAr
      ? {
          '@type': 'Service',
          name: local.serviceAr,
          url: local.canonical,
          areaServed: local.hasVerifiedCoverage ? place : undefined,
        }
      : undefined,
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map(({ href, label }, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: label,
        item: new URL(href, site).href,
      })),
    },
  };
}

function anchor({ href, label }: Link) {
  return `<a href="${escape(href)}">${escape(label)}</a>`;
}

function section(title: string, links: Link[]) {
  if (!links.length) return '';
  const items = links.map((link) => '<li>' + anchor(link) + '</li>');
  return `<section class="links"><h2>${escape(title)}</h2><ul>${items.join('')}</ul></section>`;
}

function shell(page: Page, title: string, description: string, body: string) {
  const local = 'neighborhoodAr' in page ? page : null;
  const crumbs = trail(page);
  const links = crumbs.map((link, i) =>
    i === crumbs.length - 1
      ? `<li aria-current="page">${escape(link.label)}</li>`
      : '<li>' + anchor(link) + '</li>',
  );
  const heading = escape(title);
  const summary = escape(description);
  const url = escape(page.canonical);
  const robots = local?.isIndexable ? 'index, follow' : 'noindex, follow';
  const place = local ? local.neighborhoodAr + '، ' + page.cityAr : page.cityAr;
  const request = local?.requestHref
    ? `<div class="action"><a class="cta" href="${escape(local.requestHref)}">${local.serviceAr ? 'اطلب هذه الخدمة' : 'اطلب خدمة منزلية'}</a></div>`
    : '';
  return `<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${heading} | بأمرك</title>
<meta name="description" content="${summary}"><meta name="robots" content="${robots}">
<link rel="canonical" href="${url}"><link rel="icon" href="/bamrak/mark.svg">
<meta property="og:url" content="${url}"><meta property="og:type" content="website">
<meta property="og:title" content="${heading}"><meta property="og:description" content="${summary}">
<meta property="og:image" content="${site}/bamrak/villa.webp"><meta property="og:locale" content="ar_SY">
<style>${neighborhoodStyles}</style>
<script type="application/ld+json">${json(structuredData(page, title, description, crumbs))}</script>
<script id="bamrak-seo-data" type="application/json">${json(page)}</script>
</head><body${request ? ' class="request"' : ''}>
<header><a class="brand" href="/"><img src="/bamrak/mark.svg" width="40" height="40" alt="">بأمرك</a>
<nav aria-label="التنقل الرئيسي"><a href="/cities">دليل المدن</a><a href="/guides">المدوّنة</a></nav></header>
<main>
<nav class="crumbs" aria-label="مسار الصفحة"><ol>${links.join('')}</ol></nav>
<section class="hero"><div>
<p class="place"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12Z"/><circle cx="12" cy="10" r="3"/></svg>${escape(place)}</p>
<h1>${heading}</h1><p class="lead">${summary}</p>${request}</div>
<div class="art"><img src="/bamrak/villa-320.webp" srcset="/bamrak/villa-320.webp 320w, /bamrak/villa-512.webp 512w, /bamrak/villa.webp 980w" sizes="(max-width: 46rem) 72px, min(30vw, 320px)" width="320" height="320" alt="" fetchpriority="high"></div></section>
${body}
</main>
<footer><a href="/cities/${escape(page.citySlug)}">خدمات ${escape(page.cityAr)}</a><a href="/guides-archive">فهرس المقالات</a><a href="/legal/contact">تواصل معنا</a></footer>
</body></html>`;
}

export function renderNeighborhoodDirectory(page: NeighborhoodDirectory): string {
  const directory = NeighborhoodDirectorySchema.parse(page);
  return shell(
    directory,
    'أحياء ' + directory.cityAr,
    !directory.links.length
      ? 'يمكنك تصفّح خدمات المدينة إلى أن تتوفر أدلة الأحياء.'
      : 'اختر حيّك في ' +
          directory.cityAr +
          ' للاطّلاع على دليل الخدمات المنزلية وطريقة طلب الزيارة.',
    directory.links.length
      ? section('اختر الحي', directory.links)
      : section('تصفّح الخدمات', [
          { href: '/cities/' + directory.citySlug, label: 'خدمات ' + directory.cityAr },
        ]),
  );
}

function serviceInfo(page: NeighborhoodDocument) {
  const guidance = page.guidance;
  const price = guidance
    ? `<section class="price"><h2>تكلفة استرشادية</h2>
<p>${escape(guidance.text)}</p>
<small>المصدر ${escape(guidance.source)} · <time datetime="${escape(guidance.date)}">${dateFormat.format(new Date(guidance.date))}</time></small></section>`
    : '';
  const status = page.hasVerifiedCoverage
    ? !page.serviceAr
      ? 'يوجد مهني معتمد يخدم الحي. تأكّد من توفر التخصص المطلوب وموعد الزيارة.'
      : 'يوجد مهني معتمد ضمن نطاق الخدمة. تأكّد من الموعد وأجرة الوصول قبل الحجز.'
    : 'لم تتأكد بعد تغطية مهنيّ لهذا الحي.';
  const note = page.requestHref
    ? (page.requestMessageAr ?? 'يمكنك إرسال طلبك. يتوقف تأكيد الزيارة على ردّ المهني.')
    : 'استقبال الطلبات متوقف حاليًا لهذه الصفحة.';
  const paragraphs = page.contentAr
    .split(/\r?\n(?:[ \t]*\r?\n)+/u)
    .map((text) => '<p>' + escape(text) + '</p>');
  return `<div class="layout"><div><section class="story"><h2>دليل ${escape(page.neighborhoodAr)}</h2>${paragraphs.join('')}</section>${price}</div>
<aside class="tip"><h2>التغطية في الحي</h2><p>${status}</p><p>${escape(note)}</p></aside></div>`;
}

const faq = `<section class="faq"><h2>قبل إرسال الطلب</h2>
<details><summary>كيف أصف العمل المطلوب؟</summary><p>اذكر ما تريد إصلاحه أو تركيبه، وعدد القطع والموعد المناسب. حدّد موقع العمل في حقل الموقع وتجنّب كتابة عنوانك التفصيلي في وصف الطلب.</p></details>
<details><summary>ما الذي أقارنه بين العروض؟</summary><p>راجع أجرة الكشف والوصول والعمل، واسأل عمّا يشمله العرض من مواد وقطع قبل مقارنة المجموع والاتفاق على موعد.</p></details></section>`;

export function renderNeighborhoodDocument(page: NeighborhoodDocument): string {
  const item = NeighborhoodDocumentSchema.parse(page);
  const content = [
    serviceInfo(item),
    section(item.serviceAr ? 'خدمات أخرى في الحي' : 'خدمات في الحي', item.services),
    item.requestHref ? faq : '',
    section('أدلة من المدوّنة', item.guides),
    section('أحياء أخرى في ' + item.cityAr, item.neighbors),
  ].join('');
  return shell(item, item.titleAr, item.descriptionAr, content);
}
