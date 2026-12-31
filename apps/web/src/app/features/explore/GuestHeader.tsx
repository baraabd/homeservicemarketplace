import { PrivacyChoices } from '../tracking/PrivacyChoices';
import { BrandMark } from '../../components/BrandMark';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { authLink, type GuestApp } from './auth-link';
import { LangToggle, useLang } from '../../i18n/LanguageContext';

export function GuestHeader({ app, returnTo }: { app: GuestApp; returnTo?: string }) {
  const { lang, t } = useLang();
  const provider = app === 'provider';
  return (
    <header className="shrink-0 border-b border-slate-100 bg-white dark:border-slate-700 dark:bg-slate-800">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-2 md:px-6">
        <Link
          to="/select"
          aria-label={lang === 'ar' ? 'العودة لاختيار التطبيق' : 'Back to app selection'}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-base font-extrabold text-slate-900 dark:text-white"
        >
          <BrandMark />
          <ArrowLeft className="rtl:rotate-180" size={18} aria-hidden />
          {lang === 'ar' ? 'بأمرك' : 'BAmrak'}
        </Link>
        <div className="flex items-center gap-2">
          <LangToggle />
          <Link
            {...authLink(app, '/login', returnTo)}
            className={`inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-bold ${provider ? 'bg-pv-accent-subtle text-pv-accent' : 'bg-amber-100 text-amber-950'}`}
          >
            {t('login')}
          </Link>
        </div>
      </div>
      <div className="mx-auto flex max-w-3xl justify-end px-3 text-slate-700 dark:text-slate-100">
        <PrivacyChoices />
      </div>
    </header>
  );
}
