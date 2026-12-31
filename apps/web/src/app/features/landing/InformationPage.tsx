import PublishedGuides from '../editorial/PublishedGuides';
import { useLocation } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';
import { PublicDocument, PublicLayout } from './PublicDocument';
import { informationPages } from './information';

export default function InformationPage() {
  const { pathname } = useLocation();
  const page = informationPages(useLang().lang === 'ar').find(
    (item) => item.path === pathname.toLowerCase().replace(/\/$/, ''),
  );
  return page ? (
    <PublicLayout>
      <PublicDocument page={page}>{page.path === '/guides' && <PublishedGuides />}</PublicDocument>
    </PublicLayout>
  ) : null;
}
