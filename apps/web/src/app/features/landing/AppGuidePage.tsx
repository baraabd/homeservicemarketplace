import { Link, useLocation } from 'react-router';
import { ArrowUpRight, BriefcaseBusiness, House } from 'lucide-react';
import { nativeRuntime } from '../../../runtime/environment';
import { useAuth } from '../../../lib/auth-provider';
import { INTENDED_APP_PATHS, setIntendedApp } from '../../../lib/intended-app';
import { useLang } from '../../i18n/LanguageContext';
import { PublicDocument, PublicLayout } from './PublicDocument';
import { storeLinks } from './app-destinations';
import { appGuides } from './app-guides';

export default function AppGuidePage() {
  const ar = useLang().lang === 'ar';
  const { pathname } = useLocation();
  const { user, isLoading } = useAuth();
  const page = appGuides(ar).find((item) => item.path === pathname.replace(/\/$/, ''));
  if (!page) return null;
  const professional = page.path === '/apps/professional';
  const role = professional ? 'provider' : 'seeker';
  const Icon = professional ? BriefcaseBusiness : House;
  const stores = nativeRuntime ? [] : storeLinks(role);
  const target = user ? INTENDED_APP_PATHS[role] : professional ? '/explore/pro' : '/explore';
  return (
    <PublicLayout>
      <PublicDocument page={page}>
        <section className="bm-guide-start">
          {!isLoading && (
            <Link className="bm-button" to={target} onClick={() => setIntendedApp(role)}>
              <Icon aria-hidden size={19} />
              {professional
                ? ar
                  ? 'افتح تطبيق المهني'
                  : 'Open professional app'
                : ar
                  ? 'افتح تطبيق العميل'
                  : 'Open customer app'}
            </Link>
          )}
          {stores.map(({ url, label, onClick }) => (
            <a key={url} href={url} onClick={onClick} className="bm-button">
              {label}
              <ArrowUpRight size={16} aria-hidden />
            </a>
          ))}
          {!nativeRuntime && !stores.length && (
            <p>
              {ar
                ? 'استخدم نسخة الويب الآن دون تنزيل. ستجد روابط المتاجر هنا عند توفّرها.'
                : 'Use the web app without installing anything. Store links will appear when available.'}
            </p>
          )}
        </section>
      </PublicDocument>
    </PublicLayout>
  );
}
