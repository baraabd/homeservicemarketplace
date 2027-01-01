import { createHash } from 'node:crypto';
import {
  ARTICLE_CATEGORY_LABELS,
  articleReadMinutes,
  articleSponsorAfter,
  guideArt,
  guidePictureAfter,
  guideSource,
  guideTopicLinks,
  isArticleSponsorUrl,
  type ArticleSponsor,
  type PublishedGuide,
} from '@homeservicemarketplace/contracts';
import { readerStyle } from './editorial.reader-style';

const site = 'https://bamrak.com';
const path = (slug: string) => '/guides/' + encodeURIComponent(slug);
const url = (slug: string) => site + path(slug);
export const escape = (text: string) =>
  text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');

const digest = createHash('sha256').update(readerStyle).digest('base64');
export const guidePolicy = `default-src 'none'; img-src 'self' ${site}; style-src 'sha256-${digest}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;

interface GuideDocument extends Omit<PublishedGuide, 'publishedAt'> {
  body: string;
  publishedAt: Date;
  modifiedAt: Date;
  sponsor?: ArticleSponsor | null;
  related?: PublishedGuide[];
  older?: PublishedGuide;
}

function sponsorship(ad: ArticleSponsor) {
  if (!isArticleSponsorUrl(ad.url)) return '';
  const destination = new URL(ad.url);
  return `<aside class="sponsor" data-nosnippet aria-label="إعلان مدفوع">
  <small>إعلان مدفوع · <bdi>${escape(ad.name)}</bdi></small>
  <p dir="auto">${escape(ad.text)}</p>
  <div><a class="action" href="${escape(destination.href)}" target="_blank" rel="sponsored nofollow noopener noreferrer" referrerpolicy="no-referrer">${escape(ad.cta)} ↗</a>
  <bdi dir="ltr">${escape(destination.hostname)}</bdi></div></aside>`;
}

function storyBlock(value: string) {
  if (value.startsWith('## ')) return '<h2>' + escape(value.slice(3)) + '</h2>';
  const source = guideSource(value);
  if (!source) return '<p>' + escape(value) + '</p>';
  return `<p class="source"><a href="${escape(source)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">اقرأ المصدر على <bdi dir="ltr">${escape(new URL(source).hostname)}</bdi> ↗</a></p>`;
}

function story(guide: GuideDocument, art: ReturnType<typeof guideArt>) {
  const blocks = guide.body.trim().split(/\n\s*\n/u);
  const ad = guide.sponsor;
  const after = ad && articleSponsorAfter(blocks, ad.position);
  const pictureAfter = art && guidePictureAfter(blocks);
  return blocks
    .map((value, i) => {
      let html = storyBlock(value);
      if (art && i + 1 === pictureAfter) {
        html += `<figure><img width="500" height="300" src="${escape(art.inside)}" alt="${escape(art.insideAlt)}" loading="lazy" decoding="async">
        <figcaption>${escape(art.caption)}</figcaption></figure>`;
      }
      if (ad && i + 1 === after) html += sponsorship(ad);
      return html;
    })
    .join('\n');
}

function serviceLinks(slug: string) {
  const links = guideTopicLinks(slug);
  if (!links.length) return '';
  const items = links.map(
    ({ href, label }) => `<li><a href="${escape(href)}">${escape(label)}</a></li>`,
  );
  return `<section><h2>خدمات منزلية ذات صلة</h2><ul class="topics">${items.join('')}</ul></section>`;
}

function recommended(related: PublishedGuide[]) {
  if (!related.length) return '';
  return (
    '<section><h2>اقرأ أيضًا</h2><ul class="related">' +
    related
      .map(
        (item) =>
          '<li><a href="' + escape(path(item.slug)) + '">' + escape(item.title) + '</a></li>',
      )
      .join('') +
    '</ul></section>'
  );
}

function olderGuide({ slug, related, older }: GuideDocument) {
  if (!older || older.slug === slug || related?.some((item) => item.slug === older.slug)) return '';
  return `<a class="older" rel="prev" href="${escape(path(older.slug))}"><span>المقال الأقدم</span>${escape(older.title)}</a>`;
}

function guideAction({ slug, category }: GuideDocument) {
  if (category === 'maintenance' && slug === 'moving-split-ac-aleppo')
    return { href: '/cities/aleppo/ac-repair', label: 'اطلب فني تكييف في حلب' };
  if (category === 'professional') return { href: '/apps/professional', label: 'افتح دليل المهني' };
  return { href: '/#services', label: 'اختر خدمة منزلية' };
}

export function guideDocument(guide: GuideDocument) {
  const canonical = url(guide.slug);
  const title = escape(guide.title);
  const summary = escape(guide.summary);
  const category = guide.category ?? 'planning';
  const label = ARTICLE_CATEGORY_LABELS[category].ar;
  const art = guideArt(guide.slug);
  const cover = art?.cover ?? '/bamrak/journal/' + category + '.webp';
  const coverAlt = escape(art?.coverAlt ?? '');
  const image = site + cover;
  const publisher = { '@type': 'Organization', name: 'بأمرك', url: site + '/' };
  const schema = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    mainEntityOfPage: canonical,
    headline: guide.title,
    description: guide.summary,
    inLanguage: 'ar-SY',
    articleSection: label,
    image,
    isPartOf: { '@type': 'Blog', name: 'مدوّنة بأمرك', url: site + '/guides' },
    datePublished: guide.publishedAt.toISOString(),
    dateModified: guide.modifiedAt.toISOString(),
    author: publisher,
    publisher,
  }).replace(/</gu, '\\u003c');
  const share = 'https://wa.me/?text=' + encodeURIComponent(guide.title + ' ' + canonical);
  const updated = guide.modifiedAt.toLocaleDateString('ar-SY', {
    dateStyle: 'long',
    timeZone: 'Asia/Damascus',
  });
  const minutes = articleReadMinutes(guide.body);
  const action = guideAction(guide);
  return `<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | بأمرك</title>
<meta name="description" content="${summary}"><link rel="canonical" href="${canonical}">
<meta property="og:type" content="article"><meta property="og:url" content="${canonical}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${summary}">
<meta property="og:image" content="${escape(image)}"><meta name="twitter:card" content="summary_large_image">
${coverAlt ? `<meta property="og:image:alt" content="${coverAlt}">` : ''}
<meta property="article:published_time" content="${guide.publishedAt.toISOString()}">
<meta property="article:modified_time" content="${guide.modifiedAt.toISOString()}">
<style>${readerStyle}</style><script type="application/ld+json">${schema}</script>
</head><body>
<nav aria-label="التنقل الرئيسي"><a href="/"><img width="40" height="40" alt="" src="/bamrak/mark.svg">بأمرك</a><a href="/guides">المدوّنة</a><a href="/cities">دليل المدن</a></nav>
<main><article>
<div class="meta"><strong>${label}</strong><span>وقت القراءة · ${minutes.toLocaleString('ar-SY')} د</span></div>
<h1>${title}</h1>
<p class="intro">${summary}</p>
<div class="byline"><b>تحرير بأمرك</b><time datetime="${guide.modifiedAt.toISOString()}">آخر تحديث ${updated}</time></div>
<img class="cover${art ? ' illustrated' : ''}" width="${art ? 500 : 619}" height="${art ? 300 : 410}" alt="${coverAlt}" src="${escape(cover)}" fetchpriority="high">
<div class="story">${story(guide, art)}</div></article>
<div class="actions"><a class="action" href="${action.href}">${action.label}</a>
<a href="${escape(share)}" target="_blank" rel="noopener noreferrer nofollow">شارك عبر واتساب ↗</a></div>
${serviceLinks(guide.slug)}
${recommended(guide.related ?? [])}
${olderGuide(guide)}
</main><footer><a href="/guides">المدوّنة</a><a href="/guides-archive">فهرس جميع المقالات</a><a href="/legal/contact">للتواصل والإعلان</a></footer>
</body></html>`;
}

export function guideSitemap(rows: { slug: string; modifiedAt: Date | null }[]) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...rows.map(
      ({ slug, modifiedAt }) =>
        '<url><loc>' +
        escape(url(slug)) +
        '</loc>' +
        (modifiedAt ? '<lastmod>' + modifiedAt.toISOString() + '</lastmod>' : '') +
        '</url>',
    ),
    '</urlset>',
  ].join('\n');
}
