import { Fragment } from 'react';
import { Link } from 'react-router';
import type { ArticleCategory } from '@homeservicemarketplace/contracts';
import { GUIDES_PER_PAGE } from '../../../../../../packages/contracts/src/editorial';
import { useLang } from '../../i18n/LanguageContext';
import { guideHref } from './guide-navigation';

type Props = {
  page: number;
  total?: number;
  more: boolean;
  category?: ArticleCategory;
  onSearchPage?: (page: number) => void;
};

export function GuidePages({ page, total, more, category, onSearchPage }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  // During a rolling deployment, older APIs only tell us if the next page exists.
  const last = Math.min(
    99999,
    Math.max(page + (more ? 1 : 0), Math.ceil((total ?? 0) / GUIDES_PER_PAGE)),
  );
  if (last < 2) return null;
  const pages =
    last <= 5
      ? Array.from({ length: last }, (_, i) => i + 1)
      : [...new Set([1, page - 1, page, page + 1, last])].filter((n) => n > 0 && n <= last);
  const control = (n: number, label: string, rel?: 'prev' | 'next') => {
    const name = rel ? label : (ar ? 'صفحة ' : 'Page ') + label;
    if (n === page)
      return (
        <span aria-current="page">
          <span className="sr-only">{ar ? 'صفحة ' : 'Page '}</span>
          {label}
        </span>
      );
    // A search is private to this history entry. Only publicly reproducible pages get links.
    return onSearchPage ? (
      <button type="button" onClick={() => onSearchPage(n)} aria-label={name}>
        {label}
      </button>
    ) : (
      <Link to={guideHref(n, category)} rel={rel} aria-label={name}>
        {label}
      </Link>
    );
  };
  return (
    <nav className="jr-pages" aria-label={ar ? 'صفحات المقالات' : 'Article pages'}>
      {page > 1 && control(page - 1, ar ? 'السابق' : 'Previous', 'prev')}
      <div className="jr-numbers">
        {pages.map((n, i) => (
          <Fragment key={n}>
            {n - pages[i - 1] > 1 && <span aria-hidden="true">…</span>}
            {control(n, n.toLocaleString(lang, { useGrouping: false }))}
          </Fragment>
        ))}
      </div>
      {page < last && control(page + 1, ar ? 'التالي' : 'Next', 'next')}
    </nav>
  );
}
