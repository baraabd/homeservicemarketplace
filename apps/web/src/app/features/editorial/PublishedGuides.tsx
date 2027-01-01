import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, List, Search } from 'lucide-react';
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
  GUIDES_PER_PAGE,
  guideArt,
} from '../../../../../../packages/contracts/src/editorial';
import { api } from '../../../lib/api';
import { nativeRuntime } from '../../../runtime/environment';
import { useLang } from '../../i18n/LanguageContext';
import { GuidePages } from './GuidePages';
import { guideCategory, guideHref, guidePage } from './guide-navigation';
import './journal.css';

const publicOrigin = nativeRuntime ? 'https://bamrak.com' : '';
const endpoint = '/v1/editorial/guides';
const cover = (category: ArticleCategory) => '/bamrak/journal/' + category + '.webp';

function useGuides(
  page: number,
  category?: ArticleCategory,
  q?: string,
  limit: number = GUIDES_PER_PAGE,
) {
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
  const href = publicOrigin + '/guides/' + item.slug;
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

export default function PublishedGuides() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const location = useLocation();
  const navigate = useNavigate();
  const page = guidePage(location.search);
  const category = guideCategory(location.search);
  // A copied public URL must never contain a visitor's free-text search.
  const stored: unknown = location.state?.guideSearch;
  const q = typeof stored === 'string' ? stored : undefined;
  const [draft, setDraft] = useState<{ key: string; text: string }>();
  const search = draft?.key === location.key ? draft.text : (q ?? '');
  const articles = useGuides(page, category, q);
  const all = ar ? 'الكل' : 'All';
  function browse(next: number, topic?: ArticleCategory, query?: string) {
    setDraft(undefined);
    void navigate(guideHref(next, topic), { state: query ? { guideSearch: query } : null });
  }
  const previous = useRef(page);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (previous.current === page) return;
    previous.current = page;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'start' });
  }, [page]);
  return (
    <section id="journal-browse" aria-labelledby="journal-title">
      <div className="jr-head">
        <div className="jr-heading">
          <h2 id="journal-title" ref={heading} tabIndex={-1}>
            {ar ? 'المقالات' : 'Articles'}
            <span className="sr-only">
              {(ar ? '، صفحة ' : ', page ') + page.toLocaleString(lang)}
            </span>
          </h2>
          <a className="jr-archive" href={publicOrigin + '/guides-archive'}>
            <List size={18} aria-hidden />
            {ar ? 'فهرس المقالات' : 'Article index'}
          </a>
        </div>
        <form
          className="jr-find"
          role="search"
          aria-label={ar ? 'بحث في المدونة' : 'Blog search'}
          onSubmit={(e) => {
            e.preventDefault();
            browse(1, category, search.trim());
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
              setDraft({ key: location.key, text: e.target.value });
              if (!e.target.value && q) browse(1, category);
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
            onClick={() => browse(1, value, q)}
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
                  <button type="button" onClick={() => browse(1)}>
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
          {articles.data.items.length > 0 && (
            <GuidePages
              page={page}
              category={category}
              total={articles.data.total}
              more={articles.data.more}
              onSearchPage={q ? (next) => browse(next, category, q) : undefined}
            />
          )}
        </>
      )}
    </section>
  );
}
