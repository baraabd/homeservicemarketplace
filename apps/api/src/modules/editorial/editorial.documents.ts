import { createHash } from 'node:crypto';
import type { PublishedGuide } from '@homeservicemarketplace/contracts';

const site = 'https://bamrak.com';
const url = (slug: string) => site + '/guides/' + encodeURIComponent(slug);
const escape = (text: string) =>
  text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');

const styles = `body{background:#f8fafc;color:#142747;margin:0;font:1.12rem/1.95 system-ui,sans-serif}
main{max-width:45rem;padding:clamp(1rem,5vw,3rem);margin:auto;overflow-wrap:anywhere}
nav{display:flex;gap:1.4rem;flex-wrap:wrap;border-bottom:1px solid #d5deeb;padding-bottom:1rem}
a{color:#144cb7;font-weight:650}nav a:first-child{margin-inline-end:auto;text-decoration:none}
h1{font-size:clamp(1.7rem,5vw,2.4rem);line-height:1.5;margin:2rem 0 1rem}
time{font-size:.94rem;color:#495975}p{white-space:pre-line}
.intro{border-inline-start:4px solid #f47e16;padding-inline-start:1rem;font-weight:600}
.cta{display:inline-block;background:#1747af;color:white;padding:.65rem 1.4rem;border-radius:.9rem;text-decoration:none}`;

// Keep active content disabled. Only this constant stylesheet is authorized.
const digest = createHash('sha256').update(styles).digest('base64');
export const guidePolicy = `default-src 'none'; style-src 'sha256-${digest}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;

interface GuideDocument extends PublishedGuide {
  body: string;
  publishedAt: Date;
  modifiedAt: Date;
}

export function guideDocument(guide: GuideDocument) {
  const canonical = url(guide.slug);
  const title = escape(guide.title);
  const summary = escape(guide.summary);
  const publisher = { '@type': 'Organization', name: 'بأمرك', url: site + '/' };
  const schema = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Article',
    mainEntityOfPage: canonical,
    headline: guide.title,
    description: guide.summary,
    inLanguage: 'ar-SY',
    datePublished: guide.publishedAt.toISOString(),
    dateModified: guide.modifiedAt.toISOString(),
    author: publisher,
    publisher,
  }).replace(/</gu, '\\u003c');

  return `<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | بأمرك</title>
<meta name="description" content="${summary}"><link rel="canonical" href="${canonical}">
<meta property="og:type" content="article"><meta property="og:url" content="${canonical}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${summary}">
<meta property="og:image" content="${site}/bamrak/villa.webp">
<style>${styles}</style><script type="application/ld+json">${schema}</script>
</head><body><main>
<nav><a href="${site}/">بأمرك • BAmrak</a><a href="${site}/guides">مركز المعرفة</a><a href="${site}/cities">دليل المدن</a></nav>
<article><h1>${title}</h1>
<time datetime="${guide.modifiedAt.toISOString()}">آخر تحديث ${guide.modifiedAt.toISOString().slice(0, 10)}</time>
<p class="intro">${summary}</p>
${guide.body
  .split(/\n\s*\n/u)
  .map((value) => '<p>' + escape(value) + '</p>')
  .join('\n')}
</article><a class="cta" href="${site}/#services">اختر خدمة منزلية</a></main></body></html>`;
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
