import PublishedGuides from '../editorial/PublishedGuides';
import { useLocation } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';
import { PublicDocument, PublicLayout } from './PublicDocument';
import { informationPages } from './information';

export default function InformationPage() {
  const { pathname } = useLocation();
  const ar = useLang().lang === 'ar';
  const page = informationPages(ar).find(
    (item) => item.path === pathname.toLowerCase().replace(/\/$/, ''),
  );
  return page ? (
    <PublicLayout>
      {page.path === '/guides' ? (
        <div className="jr-index">
          <PublicDocument page={page}>
            <PublishedGuides />
            <h2 className="jr-short">{ar ? 'أدلّة سريعة' : 'Quick guides'}</h2>
          </PublicDocument>
        </div>
      ) : (
        <PublicDocument page={page} />
      )}
    </PublicLayout>
  ) : null;
}
