import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { nativeRuntime } from '../../../../runtime/environment';
import { useLang } from '../../../i18n/LanguageContext';
import { PublicDocument, PublicLayout } from '../PublicDocument';
import { SITE } from '../search-identity';
import { usePublicPage } from '../use-public-page';
import { localPages } from './content';
import { LocalService } from './LocalService';
import { listNeighborhoods } from './neighborhoods';

function NeighborhoodLinks({ city }: { city: string }) {
  const { lang } = useLang();
  const links = useQuery({
    queryKey: ['guest', 'neighborhoods', city],
    queryFn: ({ signal }) => listNeighborhoods(city, signal),
    retry: false,
    staleTime: 60_000,
  });
  if (links.isPaused || links.isError || !links.data?.length) return null;
  // These are standalone Nest documents. A WebView's local origin cannot
  // serve them and SPA navigation would return to the city guide wildcard.
  const origin = nativeRuntime ? import.meta.env.VITE_CANONICAL_WEB_ORIGIN || SITE : '';
  const base = origin + '/cities/' + city + '/neighborhoods';
  return (
    <nav
      className="bm-topics mb-6"
      aria-label={lang === 'ar' ? 'أدلة الأحياء' : 'Neighborhood guides'}
    >
      <a href={base} hrefLang="ar">
        {lang === 'ar' ? 'كل الأحياء' : 'All neighborhoods'}
      </a>
      {links.data.slice(0, 5).map((place) => (
        <a key={place.slug} href={base + '/' + place.slug} hrefLang="ar">
          {place[lang]}
        </a>
      ))}
    </nav>
  );
}

function MissingGuide() {
  const ar = useLang().lang === 'ar';
  usePublicPage({ title: '', description: '', path: '/cities' }, true);
  return (
    <section className="space-y-4 py-10">
      <h1 className="text-2xl">{ar ? 'الدليل غير متاح' : 'Guide unavailable'}</h1>
      <Link to="/cities" className="font-bold text-blue-800 underline">
        {ar ? 'تصفّح أدلّة المدن' : 'Browse city guides'}
      </Link>
    </section>
  );
}

export default function LocalPage() {
  const { lang } = useLang();
  const { pathname } = useLocation();
  const page = localPages(lang === 'ar').find((item) => item.path === pathname.replace(/\/$/, ''));
  return (
    <PublicLayout>
      {page ? (
        <PublicDocument page={page}>
          {page.city && !page.category && (
            <NeighborhoodLinks city={page.path.slice('/cities/'.length)} />
          )}
          {page.catalogCity && page.city && (
            <LocalService
              city={page.city}
              catalogCity={page.catalogCity}
              category={page.category}
            />
          )}
        </PublicDocument>
      ) : (
        <MissingGuide />
      )}
    </PublicLayout>
  );
}
