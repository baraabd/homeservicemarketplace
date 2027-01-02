import { GUIDES_PER_PAGE } from '@homeservicemarketplace/contracts';
import { escape } from './editorial.documents';
import { readerStyle } from './editorial.reader-style';

interface GuideArchive {
  page: number;
  skip: number;
  more: boolean;
  items: { slug: string; title: string }[];
}

const archivePath = (page: number) => (page === 1 ? '/guides-archive' : '/guides-archive/' + page);

// Each group mirrors a numbered page, with real links even without client JavaScript.
export function archiveDocument({ items, page, skip, more }: GuideArchive) {
  const title = 'فهرس أدلة الخدمات المنزلية في سوريا' + (page > 1 ? ' · ' + page : '');
  const sections: string[] = [];
  for (let i = 0; i < items.length; i += GUIDES_PER_PAGE) {
    const number = 1 + (skip + i) / GUIDES_PER_PAGE;
    const href = number === 1 ? '/guides' : '/guides?page=' + number;
    const links = items
      .slice(i, i + GUIDES_PER_PAGE)
      .map(
        ({ slug, title }) =>
          '<li><a href="/guides/' + encodeURIComponent(slug) + '">' + escape(title) + '</a></li>',
      );
    sections.push(`<section><h2><a href="${href}">صفحة المدونة ${number}</a></h2>
      <ol start="${skip + i + 1}">${links.join('')}</ol></section>`);
  }
  return `<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | بأمرك</title>
<meta name="description" content="تصفّح مقالات بأمرك حول صيانة المنزل واختيار المهنيين وتخطيط تكاليف الخدمات في المدن السورية.">
<link rel="canonical" href="https://bamrak.com${archivePath(page)}">
<style>${readerStyle}</style></head><body>
<nav aria-label="التنقل الرئيسي"><a href="/"><img src="/bamrak/mark.svg" width="40" height="40" alt="">بأمرك</a>
<a href="/guides">المدوّنة</a><a href="/cities">دليل المدن</a></nav>
<main><h1>${title}</h1>
${sections.length ? '<p class="intro">المقالات مرتّبة من الأحدث إلى الأقدم. اختر العنوان لقراءة المقال أو رقم الصفحة لتصفّح الملخصات والصور.</p>' + sections.join('') : '<p>لا توجد مقالات منشورة حاليًا.</p>'}
</main><footer>
${page > 1 ? `<a rel="prev" href="${archivePath(page - 1)}">أحدث</a>` : ''}
<a href="/guides">البحث في المدونة</a>
${more ? `<a rel="next" href="${archivePath(page + 1)}">مقالات أقدم</a>` : ''}
</footer></body></html>`;
}
