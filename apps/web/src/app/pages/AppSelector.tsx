import { lazy, Suspense, useState } from 'react';
import { BriefcaseBusiness, CircleUserRound, MapPin, Menu, X } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../lib/auth-provider';
import { setIntendedApp } from '../../lib/intended-app';
import { isTechnicalOnlySession } from '../../lib/technical-access';
import { LangToggle, useLang } from '../i18n/LanguageContext';
import {
  LEGAL_PAGE_IDS,
  LEGAL_PAGE_TITLES,
  legalPath,
} from '../features/legal/copy/legal-navigation.copy';
import { AppAccess } from '../features/landing/AppAccess';
import { ServiceDiscovery } from '../features/landing/ServiceDiscovery';
import { PublicProfessionals } from '../features/landing/PublicProfessionals';
import { JourneyGuide } from '../features/landing/JourneyGuide';
import '../features/landing/landing.css';

const Tools = lazy(() => import('../features/landing/Tools'));

export function AppSelector() {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const { user, isLoading } = useAuth();
  const [menu, setMenu] = useState(false);
  const [city, setCity] = useState('');
  const [tools, setTools] = useState(false);
  const blocked = Boolean(user?.customerRoleRevoked || isTechnicalOnlySession(user?.roles));
  const links = [
    ['services', ar ? 'الخدمات' : 'Services'],
    ['apps', ar ? 'التطبيقات' : 'Apps'],
    ['tools', ar ? 'أدوات مفيدة' : 'Tools'],
    ['professionals', ar ? 'المهنيون' : 'Professionals'],
    ['how', ar ? 'كيف يعمل؟' : 'How it works'],
  ];
  return (
    <div dir={dir} lang={lang} id="start" className="bm">
      <header
        className="bm-header"
        onKeyDown={(e) => {
          if (e.key === 'Escape') setMenu(false);
        }}
      >
        <div className="bm-wrap">
          <a href="#start" className="bm-brand" onClick={() => setMenu(false)}>
            <img width="52" height="52" alt="" src="/bamrak/mark.svg" />
            <span>
              <b data-testid="selector-brand">{ar ? 'بأمرك' : 'BAmrak'}</b>
              <small>{ar ? 'للخدمات والصيانة المنزلية' : 'Home services & repairs'}</small>
            </span>
          </a>
          <nav
            id="bm-nav"
            className={menu ? 'bm-visible' : ''}
            aria-label={ar ? 'التنقل الرئيسي' : 'Main navigation'}
          >
            {links.map(([href, label]) => (
              <a key={href} href={'#' + href} onClick={() => setMenu(false)}>
                {label}
              </a>
            ))}
          </nav>
          <div className="bm-actions">
            <LangToggle />
            <a className="bm-account" href="#apps" onClick={() => setMenu(false)}>
              <CircleUserRound size={19} aria-hidden />
              {user ? (ar ? 'حسابي' : 'My account') : ar ? 'تسجيل الدخول' : 'Sign in'}
            </a>
            <Link
              className="bm-button bm-orange bm-join"
              to={user ? '/provider' : '/explore/pro'}
              onClick={() => setIntendedApp('provider')}
            >
              <BriefcaseBusiness size={17} aria-hidden />
              {ar ? 'للمهنيين' : 'For pros'}
            </Link>
            <button
              type="button"
              className="bm-menu"
              aria-label={ar ? 'القائمة' : 'Menu'}
              aria-controls="bm-nav"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main>
        <ServiceDiscovery signedIn={!!user} loading={isLoading} blocked={blocked} />
        <AppAccess signedIn={!!user} />
        <section id="tools" className="bm-wrap bm-section">
          <div className="bm-tools">
            <div className="bm-heading">
              <div>
                <h2>{ar ? 'خطّط لعملك' : 'Plan your project'}</h2>
                <p>
                  {ar
                    ? 'احسب كمية البلاط أو الدهان، أو راجع تكاليف عرضك.'
                    : 'Estimate tiles or paint, or check your quote costs.'}
                </p>
              </div>
              <button
                type="button"
                className="bm-button"
                aria-expanded={tools}
                onClick={() => setTools(!tools)}
              >
                {tools
                  ? ar
                    ? 'إخفاء الحاسبة'
                    : 'Hide calculator'
                  : ar
                    ? 'فتح الحاسبة'
                    : 'Open calculator'}
              </button>
            </div>
            {tools && (
              <Suspense fallback={<p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>}>
                <Tools />
              </Suspense>
            )}
          </div>
        </section>
        <div className="bm-wrap bm-section">
          <form
            className="bm-city"
            role="search"
            aria-label={ar ? 'الدليل' : 'Directory'}
            onSubmit={(e) => {
              e.preventDefault();
              setCity(String(new FormData(e.currentTarget).get('city') ?? '').trim());
            }}
          >
            <MapPin size={18} aria-hidden />
            <input
              name="city"
              maxLength={80}
              aria-label={ar ? 'المدينة' : 'City'}
              placeholder={ar ? 'كل المدن' : 'All cities'}
              type="search"
              onChange={(e) => {
                if (!e.target.value) setCity('');
              }}
            />
            <button type="submit">{ar ? 'تصفية' : 'Filter'}</button>
          </form>
          <PublicProfessionals signedIn={!!user} lang={lang} city={city} />
        </div>
        <JourneyGuide />
      </main>
      <footer className="bm-footer" data-testid="app-cards-secondary">
        <div className="bm-wrap">
          <nav aria-label={ar ? 'المعلومات القانونية والتواصل' : 'Legal and contact'}>
            {LEGAL_PAGE_IDS.map((id) => (
              <Link key={id} to={legalPath(id)}>
                {LEGAL_PAGE_TITLES[id][lang]}
              </Link>
            ))}
          </nav>
          <div>
            <Link data-testid="app-card-admin" to="/admin" onClick={() => setIntendedApp('admin')}>
              {ar ? 'الإدارة' : 'Administration'}
            </Link>
            <Link to="/technical/login">
              {ar ? 'دخول الفريق التقني' : 'Technical team sign-in'}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
