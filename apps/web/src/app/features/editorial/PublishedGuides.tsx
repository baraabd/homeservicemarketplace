import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ArticlePage, PublishedGuide } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';

export default function PublishedGuides() {
  const ar = useLang().lang === 'ar';
  const [page, setPage] = useState(1);
  const articles = useQuery({
    queryKey: ['published-guides', page],
    queryFn: async ({ signal }) =>
      (
        await api.get<ArticlePage<PublishedGuide>>('/v1/editorial/guides', {
          params: { page },
          signal,
          withCredentials: false,
        })
      ).data,
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });

  if (articles.isError)
    return (
      <button type="button" className="bm-button" onClick={() => void articles.refetch()}>
        {ar ? 'تعذّر تحميل المقالات. حاول مجددًا' : 'Articles unavailable. Try again'}
      </button>
    );
  if (!articles.data || (!articles.data.items.length && page === 1)) return null;
  return (
    <section aria-label={ar ? 'مقالات بأمرك' : 'BAmrak articles'} className="bm-reading">
      {articles.data.items.map((row) => (
        <section key={row.slug} lang="ar" dir="rtl" className="wrap-anywhere">
          <h2>
            <a
              href={'/guides/' + encodeURIComponent(row.slug)}
              className="text-blue-800 underline underline-offset-4"
            >
              {row.title}
            </a>
          </h2>
          <p>{row.summary}</p>
        </section>
      ))}
      {(page > 1 || articles.data.more) && (
        <div className="flex flex-wrap gap-3 py-3">
          {page > 1 && (
            <button type="button" className="bm-button" onClick={() => setPage(page - 1)}>
              {ar ? 'الأحدث' : 'Newer'}
            </button>
          )}
          {articles.data.more && (
            <button type="button" className="bm-button" onClick={() => setPage(page + 1)}>
              {ar ? 'الأقدم' : 'Older'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
