import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import type {
  ArticleCategory,
  ArticlePage,
  PublishedGuide,
} from '@homeservicemarketplace/contracts';
import {
  ARTICLE_CATEGORIES,
  ARTICLE_CATEGORY_LABELS,
  ARTICLE_SEARCH_LIMIT,
  ARTICLE_SLUG,
  guideArt,
} from '../../../../../../packages/contracts/src/editorial';
import { api } from '../../../lib/api';
import { nativeRuntime } from '../../../runtime/environment';
import { useLang } from '../../i18n/LanguageContext';
import './journal.css';

const endpoint = '/v1/editorial/guides';
const cover = (category: ArticleCategory) => '/bamrak/journal/' + category + '.webp';

function useGuides(page: number, category?: ArticleCategory, q?: string, limit = 7) {
  return useQuery({
    queryKey: ['published-guides', { page, category, q, limit }],
    queryFn: async ({ signal }) => {
      const { data } = await api.get<ArticlePage<PublishedGuide>>(endpoint, {
        params: { page, category, q, limit },
        signal,
        withCredentials: false,
      });
      if (!Array.isArray(data?.items)) throw new Error('Article list unavailable');
      return data;
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
}

function Card({ item, lead }: { item: PublishedGuide; lead: boolean }) {
  const category = ARTICLE_CATEGORIES.find((key) => key === item.category) ?? 'planning';
  const date = item.publishedAt ? new Date(item.publishedAt) : null;
  if (!ARTICLE_SLUG.test(item.slug)) return null;
  const art = guideArt(item.slug);
  const href = (nativeRuntime ? 'https://bamrak.com' : '') + '/guides/' + item.slug;
  return (
    <article className={'jr-card' + (lead ? ' jr-main' : '')} lang="ar" dir="rtl">
      <img
        alt={art?.coverAlt ?? ''}
        src={art?.cover ?? cover(category)}
        width={619}
        height={410}
        loading="lazy"
        decoding="async"
      />
      <div className="jr-caption">
        <div className="jr-kicker">
          <span>{ARTICLE_CATEGORY_LABELS[category].ar}</span>
          {date && Number.isFinite(date.valueOf()) && (
            <time dateTime={item.publishedAt}>
              {date.toLocaleDateString('ar-SY', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
                timeZone: 'Asia/Damascus',
              })}
            </time>
          )}
        </div>
        <h3>
          <a href={href}>{item.title}</a>
        </h3>
        <p>{item.summary}</p>
        <span className="jr-go" aria-hidden="true">
          اقرأ المقال <ArrowLeft size={18} />
        </span>
      </div>
    </article>
  );
}

function Cards({ items, featured }: { items: PublishedGuide[]; featured: boolean }) {
  return (
    <div className={'jr-list' + (featured ? ' jr-feature' : '')}>
      {items.map((item, index) => (
        <Card key={item.slug} item={item} lead={featured && index === 0} />
      ))}
    </div>
  );
}

export function LandingJournal() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const result = useGuides(1, undefined, undefined, 3);
  const items = result.data?.items;
  if (items?.length) return <Cards items={items} featured />;
  return (
    <a className="jr-collection" href="/guides">
      <img
        alt=""
        width={619}
        height={410}
        loading="lazy"
        decoding="async"
        src="/bamrak/journal/journal.webp"
      />
      <div>
        <span>{ar ? 'دليل صاحب المنزل' : 'Homeowner’s guide'}</span>
        <h3>{ar ? 'كيف تختار بين عرضين مختلفين؟' : 'How do you compare two quotes?'}</h3>
        <p>
          {ar
            ? 'قارن أجرة الكشف والمواد والنقل قبل أن تتّفق على موعد الزيارة.'
            : 'Compare call-out fees, materials and travel before you book.'}
        </p>
        <span className="jr-go">
          {ar ? 'استكشف الدليل' : 'Browse the guide'}{' '}
          {ar ? <ArrowLeft size={18} /> : <ArrowRight size={18} />}
        </span>
      </div>
    </a>
  );
}

interface Filters {
  page: number;
  category?: ArticleCategory;
  q?: string;
}
export default function PublishedGuides() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filters>({ page: 1 });
  const { page, category, q } = filters;
  const articles = useGuides(page, category, q);
  const all = ar ? 'الكل' : 'All';
  const selectPage = (next: number) => {
    setFilters({ ...filters, page: next });
    document.getElementById('journal-browse')?.focus();
  };
  return (
    <section id="journal-browse" tabIndex={-1} aria-labelledby="journal-title">
      <div className="jr-head">
        <h2 id="journal-title">{ar ? 'المقالات' : 'Articles'}</h2>
        <form
          className="jr-find"
          role="search"
          aria-label={ar ? 'بحث في المدونة' : 'Blog search'}
          onSubmit={(e) => {
            e.preventDefault();
            setFilters({ category, page: 1, q: search.trim() || undefined });
          }}
        >
          <input
            aria-label={ar ? 'ابحث في المقالات' : 'Search articles'}
            placeholder={ar ? 'مثلاً، تكلفة الدهان' : 'Search by topic'}
            type="search"
            dir="auto"
            maxLength={ARTICLE_SEARCH_LIMIT}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (!e.target.value && q) setFilters({ category, page: 1 });
            }}
          />
          <button type="submit" aria-label={ar ? 'بحث' : 'Search'}>
            <Search aria-hidden size={19} />
          </button>
        </form>
      </div>
      <div className="jr-topics" role="group" aria-label={ar ? 'التصنيف' : 'Category'}>
        {[undefined, ...ARTICLE_CATEGORIES].map((value) => (
          <button
            type="button"
            aria-pressed={category === value}
            key={value ?? 'all'}
            onClick={() => setFilters({ page: 1, q, category: value })}
          >
            {value ? ARTICLE_CATEGORY_LABELS[value][lang] : all}
          </button>
        ))}
      </div>
      {articles.isError ? (
        <div className="jr-notice" role="alert">
          {ar ? 'تعذّر تحميل المقالات.' : 'Articles are currently unavailable.'}
          <button type="button" onClick={() => void articles.refetch()}>
            {ar ? 'حاول مجددًا' : 'Try again'}
          </button>
        </div>
      ) : articles.isPending ? (
        <p className="jr-notice" role="status">
          {ar ? 'نحمّل المقالات…' : 'Loading articles…'}
        </p>
      ) : (
        <>
          {!articles.data.items.length ? (
            <div className="jr-notice" role="status">
              {q || category || page > 1 ? (
                <>
                  {ar ? 'لا توجد مقالات مطابقة.' : 'No matching articles.'}
                  <button
                    type="button"
                    onClick={() => {
                      setFilters({ page: 1 });
                      setSearch('');
                    }}
                  >
                    {ar ? 'عرض الكل' : 'Clear filters'}
                  </button>
                </>
              ) : ar ? (
                'ابدأ بالأدلة السريعة أدناه إلى أن ننشر مقالات جديدة.'
              ) : (
                'Explore the quick guides below while we prepare more articles.'
              )}
            </div>
          ) : (
            <Cards items={articles.data.items} featured={page === 1 && !q && !category} />
          )}
          {(page > 1 || articles.data.more) && (
            <nav className="jr-pages" aria-label={ar ? 'صفحات المقالات' : 'Article pages'}>
              <button type="button" disabled={page === 1} onClick={() => selectPage(page - 1)}>
                {ar ? 'السابق' : 'Previous'}
              </button>
              <span aria-live="polite">
                {ar ? 'صفحة ' : 'Page '}
                {page.toLocaleString(lang)}
              </span>
              <button
                type="button"
                disabled={!articles.data.more}
                onClick={() => selectPage(page + 1)}
              >
                {ar ? 'التالي' : 'Next'}
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
