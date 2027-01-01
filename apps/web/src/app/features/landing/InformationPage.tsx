import PublishedGuides from '../editorial/PublishedGuides';
import { guideCategory, guideHref, guidePage } from '../editorial/guide-navigation';
import { useLocation } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';
import { PublicDocument, PublicLayout } from './PublicDocument';
import { informationPages } from './information';

export default function InformationPage() {
  const { pathname, search } = useLocation();
  const ar = useLang().lang === 'ar';
  const page = informationPages(ar).find(
    (item) => item.path === pathname.toLowerCase().replace(/\/$/, ''),
  );
  if (!page) return null;
  const number = page.path === '/guides' && !guideCategory(search) ? guidePage(search) : 1;
  const journal =
    number > 1
      ? {
          ...page,
          path: guideHref(number),
          title:
            page.heading +
            (ar ? ' · الصفحة ' : ' · Page ') +
            number +
            (ar ? ' | بأمرك' : ' | BAmrak'),
        }
      : page;
  return (
    <PublicLayout>
      {page.path === '/guides' ? (
        <div className="jr-index">
          <PublicDocument page={journal}>
            <PublishedGuides />
            <h2 className="jr-short">{ar ? 'أدلّة سريعة' : 'Quick guides'}</h2>
          </PublicDocument>
        </div>
      ) : (
        <PublicDocument page={page} />
      )}
    </PublicLayout>
  );
}
