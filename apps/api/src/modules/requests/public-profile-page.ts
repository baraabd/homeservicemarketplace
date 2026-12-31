import { createHash } from 'node:crypto';
import type { PublicProfileConsentService } from './public-profile-consent.service';

type Card = Awaited<ReturnType<PublicProfileConsentService['page']>>;

// No external resources, client-side scripts or analytics. This document may
// be served from both the app and API domains, with one canonical app URL.
const css = `
*{box-sizing:border-box}
body{margin:0;background:#f6f7fb;color:#14264a;font:1rem/1.75 system-ui,sans-serif}
main{width:min(94%,42rem);margin:clamp(1rem,6vh,5rem) auto;padding:clamp(1rem,4vw,2.5rem);border-radius:1.75rem;background:white;border:1px solid #e3e7ef;overflow-wrap:anywhere}
header,ul,dl{display:flex;flex-wrap:wrap;gap:.65rem;align-items:center}
header{justify-content:space-between}
header span,li{background:#edf5f2;color:#195a48;padding:.25rem .8rem;border-radius:1rem}
a{color:#274997;font-weight:700;text-underline-offset:.25rem}
a:focus-visible{outline:3px solid #ae4c10;outline-offset:4px}
h1{font-size:clamp(1.65rem,6vw,2.4rem);line-height:1.3;margin:1.6rem 0 .4rem}
h2{font-size:1.1rem;margin:1.4rem 0 .5rem}
p{margin:.5rem 0;color:#415574}
dl{background:#f7f8fc;padding:1rem;border-radius:1rem;margin:1.5rem 0}
dl div{flex:1;min-width:7rem}
dt{font-size:.875rem}
dd{font-weight:bold;font-size:1.3rem;margin:0}
ul{list-style:none;padding:0;margin:0}
li{background:#eff1fd;color:#273d88}
.cta{display:block;background:#243f94;color:white;text-align:center;padding:.85rem 1rem;border-radius:1rem;text-decoration:none}
footer{font-size:.93rem;margin-top:1rem}
`;
const styleHash = createHash('sha256').update(css).digest('base64');
export const pageCsp =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'sha256-" +
  styleHash +
  "'";

function escape(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function profileDocument(card: Card, origin: string, url: string) {
  const title = card.name + ' | ' + card.services[0] + ' في ' + card.city + ' | بأمرك';
  const summary =
    'خدمات ' +
    card.name +
    ' في ' +
    card.city +
    ' على منصة بأمرك. ' +
    card.services.join('، ') +
    '. اطّلع على الملف وشروط الطلب قبل الحجز.';
  // A directory listing can represent either a workshop or an individual.
  const graph = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    url,
    description: summary,
    inLanguage: 'ar-SY',
    isPartOf: { '@type': 'WebSite', '@id': origin + '/#website', name: 'بأمرك', url: origin + '/' },
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(summary)}">
<link rel="canonical" href="${escape(url)}">
<meta property="og:title" content="${escape(title)}"><meta property="og:url" content="${escape(url)}">
<style>${css}</style><script type="application/ld+json">${graph}</script></head>
<body><main>
<header><a href="${escape(origin)}/">بأمرك · BAmrak</a><span>هوية موثّقة</span></header>
<h1><bdi>${escape(card.name)}</bdi></h1>
<p>منطقة العمل في ${escape(card.city)}، سوريا</p>
<h2>الخدمات المعتمدة</h2>
<ul>${card.services.map((name) => '<li>' + escape(name) + '</li>').join('')}</ul>
<dl><div><dt>أعمال مكتملة</dt><dd>${card.jobs}</dd></div>
<div><dt>عدد التقييمات</dt><dd>${card.reviews}</dd></div>
${card.reviews > 0 ? '<div><dt>متوسط التقييم</dt><dd>' + card.rating + ' من 5</dd></div>' : ''}</dl>
<a class="cta" href="${escape(origin)}/explore/directory/${encodeURIComponent(card.handle)}">عرض الملف وخيارات الطلب</a>
<footer>تأكد من الموعد والمواد وأجرة الكشف قبل الحجز. <a href="${escape(origin)}/guides">دليل طلب الخدمة</a></footer>
</main></body></html>`;
}
