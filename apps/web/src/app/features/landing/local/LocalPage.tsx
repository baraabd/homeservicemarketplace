import { usePublicPage } from '../use-public-page';
import { Link, useLocation } from 'react-router';
import { useLang } from '../../../i18n/LanguageContext';
import { PublicDocument, PublicLayout } from '../PublicDocument';
import { localPages } from './content';
import { LocalService } from './LocalService';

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
