import { useState } from 'react';
import { Search } from 'lucide-react';
import {
  ARTICLE_CATEGORIES,
  ARTICLE_CATEGORY_LABELS,
  ARTICLE_SEARCH_LIMIT,
  type ArticleCategory,
  type ArticlePage,
  type EditorialItem,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { useReportText } from '../admin-tracking/tracking-copy';

export type LibraryFilters = { page: number; q?: string; category?: ArticleCategory };

interface Props {
  data?: ArticlePage<EditorialItem>;
  loading: boolean;
  failure: boolean;
  pending: boolean;
  filters: LibraryFilters;
  selected: string;
  onSearch: (filters: LibraryFilters) => void;
  onOpen: (slug: string) => void;
  onRetry: () => void;
  states: Record<EditorialItem['stage'], string>;
}

export default function ArticleLibrary({
  data,
  loading,
  failure,
  pending,
  filters,
  selected,
  onSearch,
  onOpen,
  onRetry,
  states,
}: Props) {
  const { lang } = useLang();
  const { t, n } = useReportText();
  const [query, setQuery] = useState('');
  const filtered = Boolean(filters.q || filters.category);
  return (
    <aside className="bm-library" aria-label={t('Articles', 'المقالات')}>
      <h3>{t('Articles', 'المقالات')}</h3>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch({ ...filters, page: 1, q: query.trim() || undefined });
        }}
      >
        <div className="bm-search-row">
          <input
            type="search"
            dir="auto"
            value={query}
            maxLength={ARTICLE_SEARCH_LIMIT}
            aria-label={t('Search articles', 'بحث في المقالات')}
            placeholder={t('Search articles', 'بحث في المقالات')}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <button type="submit" aria-label={t('Search', 'بحث')}>
            <Search size={18} aria-hidden />
          </button>
        </div>
        <select
          value={filters.category ?? ''}
          aria-label={t('Filter articles by topic', 'تصفية المقالات حسب التصنيف')}
          onChange={(event) =>
            onSearch({
              page: 1,
              q: query.trim() || undefined,
              category: (event.target.value || undefined) as ArticleCategory | undefined,
            })
          }
        >
          <option value="">{t('All categories', 'كل التصنيفات')}</option>
          {ARTICLE_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {ARTICLE_CATEGORY_LABELS[value][lang]}
            </option>
          ))}
        </select>
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              onSearch({ page: 1 });
            }}
          >
            {t('Clear filters', 'إلغاء التصفية')}
          </button>
        )}
      </form>
      {loading && <p role="status">{t('Loading…', 'جارٍ التحميل…')}</p>}
      {failure && (
        <button type="button" onClick={onRetry}>
          {t('Retry loading articles', 'إعادة تحميل المقالات')}
        </button>
      )}
      {data?.items.length === 0 && (
        <p role="status">
          {filtered
            ? t('No matching articles.', 'لا توجد مقالات مطابقة.')
            : t('No articles yet.', 'لا توجد مقالات بعد.')}
        </p>
      )}
      {data && data.items.length > 0 && (
        <div className="bm-library-list">
          {data.items.map((row) => (
            <button
              type="button"
              className="bm-article-choice"
              key={row.slug}
              aria-current={row.slug === selected ? 'true' : undefined}
              disabled={pending}
              onClick={() => onOpen(row.slug)}
            >
              <b lang="ar" dir="rtl">
                {row.title}
              </b>
              <small>
                {states[row.stage]}
                {row.sponsored && t(' · Ad', ' · إعلان')}
                {row.live && row.stage !== 'published' && t(' · Live version', ' · نسخة منشورة')}
              </small>
            </button>
          ))}
        </div>
      )}
      {(filters.page > 1 || data?.more) && (
        <div className="bm-editor-actions">
          {filters.page > 1 && (
            <button
              type="button"
              disabled={pending}
              onClick={() => onSearch({ ...filters, page: filters.page - 1 })}
            >
              {t('Previous', 'السابق')}
            </button>
          )}
          <span>{n(filters.page)}</span>
          {data?.more && (
            <button
              type="button"
              disabled={pending}
              onClick={() => onSearch({ ...filters, page: filters.page + 1 })}
            >
              {t('Next', 'التالي')}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
