import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useRootContext } from '../../Root';
import { HomeTabs } from '../../components/home/HomeTabs';
import { ServiceFinder } from '../../components/home/ServiceFinder';
import { useLang } from '../../i18n/LanguageContext';
import { authLink } from './auth-link';
import { GuestHeader } from './GuestHeader';

export default function GuestHome() {
  const { openWizard, guestNotice } = useRootContext();
  const { lang, t } = useLang();
  const [search, setSearch] = useState('');
  const content = useRef<HTMLElement>(null);

  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-white">
      <GuestHeader app="seeker" />
      <main ref={content} className="min-h-0 flex-1 overflow-y-auto pb-5">
        <h1 className="sr-only">
          {lang === 'ar' ? 'استكشاف الخدمات المنزلية' : 'Explore home services'}
        </h1>
        {guestNotice}
        <ServiceFinder guest onServiceSelect={openWizard} search={search} setSearch={setSearch} />
        <p className="mt-4 px-4 text-center text-sm">
          {lang === 'ar' ? 'تفضّل التسجيل الآن؟' : 'Prefer to register now?'}{' '}
          <Link
            {...authLink('seeker', '/signup')}
            className="inline-flex min-h-11 items-center font-semibold text-amber-800 underline dark:text-amber-300"
          >
            {t('signUp')}
          </Link>
        </p>
      </main>
      <HomeTabs
        guest
        activeTab="home"
        onHome={() => {
          if (content.current) content.current.scrollTop = 0;
        }}
      />
    </div>
  );
}
