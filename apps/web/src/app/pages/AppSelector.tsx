import { PrivacyChoices } from '../features/tracking/PrivacyChoices';
import { nativeRuntime } from '../../runtime/environment';
import { useRef, useState } from 'react';
import { BriefcaseBusiness, CircleUserRound, MapPin, Menu, X } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../lib/auth-provider';
import { setIntendedApp } from '../../lib/intended-app';
import { marketplaceEntry } from '../features/landing/app-entry';
import { LangToggle, useLang } from '../i18n/LanguageContext';
import { LandingFooter } from '../features/landing/footer/LandingFooter';
import { AppAccess } from '../features/landing/AppAccess';
import { ServiceDiscovery } from '../features/landing/ServiceDiscovery';
import { PublicProfessionals } from '../features/landing/PublicProfessionals';
import { JournalSection } from '../features/landing/JournalSection';
import { JourneyGuide } from '../features/landing/JourneyGuide';
import '../features/landing/landing.css';

export function AppSelector() {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const { user, isLoading } = useAuth();
  const toggle = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [city, setCity] = useState('');

  const { customer, professional, canApply } = marketplaceEntry(user);
  const blocked = !!user && !customer;
  const showProfessional = !user || professional || canApply;
  const access =
    nativeRuntime && isLoading ? (
      <p className="bm-wrap bm-section" role="status">
        {ar ? 'جارٍ استعادة الجلسة…' : 'Restoring session…'}
      </p>
    ) : (
      <AppAccess user={user} />
    );
  const links = [
    ['services', ar ? 'الخدمات' : 'Services'],
    ['apps', ar ? 'حسابك' : 'Your account'],
    ['tools', ar ? 'الحاسبات' : 'Calculators'],
    ['professionals', ar ? 'المهنيون' : 'Professionals'],
    ['how', ar ? 'كيف يعمل؟' : 'How it works'],
    ['guides', ar ? 'المدوّنة' : 'Blog'],
  ];
  return (
    <div dir={dir} lang={lang} id="start" className={nativeRuntime ? 'bm bm-installed' : 'bm'}>
      <header
        className="bm-header"
        onKeyDown={(e) => {
          if (menu && e.key === 'Escape') {
            setMenu(false);
            toggle.current?.focus();
          }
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
            {links.map(([href, label]) =>
              href === 'tools' || href === 'guides' ? (
                <Link key={href} to={'/' + href} onClick={() => setMenu(false)}>
                  {label}
                </Link>
              ) : (
                <a key={href} href={'#' + href} onClick={() => setMenu(false)}>
                  {label}
                </a>
              ),
            )}
            {menu && (
              <Link className="bm-inspire" to="/guides" onClick={() => setMenu(false)}>
                <strong>{ar ? 'أفكار لبيتك' : 'Ideas for your home'}</strong>
                <span>
                  {ar
                    ? 'كيف تقارن عروض المهنيين وتخطط لميزانيتك؟'
                    : 'Learn how to plan your budget and compare quotes.'}
                </span>
              </Link>
            )}
          </nav>
          <div className="bm-actions">
            <LangToggle />
            <a className="bm-account" href="#apps" onClick={() => setMenu(false)}>
              <CircleUserRound size={19} aria-hidden />
              {user ? (ar ? 'حسابي' : 'My account') : ar ? 'تسجيل الدخول' : 'Sign in'}
            </a>
            {showProfessional && (
              <Link
                className="bm-button bm-orange bm-join"
                to={user ? '/provider' : '/explore/pro'}
                onClick={() => setIntendedApp('provider')}
              >
                <BriefcaseBusiness size={17} aria-hidden />
                {ar ? 'للمهنيين' : 'For pros'}
              </Link>
            )}
            <button
              type="button"
              className="bm-menu"
              ref={toggle}
              aria-label={ar ? 'القائمة' : 'Menu'}
              aria-controls="bm-nav"
              aria-expanded={menu}
              onClick={() => {
                setMenu(!menu);
                if (!menu)
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLAnchorElement>('#bm-nav a')?.focus(),
                  );
              }}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="bm-wrap flex justify-end text-slate-700">
          <PrivacyChoices />
        </div>
        {nativeRuntime && access}
        <ServiceDiscovery signedIn={!!user} loading={isLoading} blocked={blocked} />
        {!nativeRuntime && access}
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
        <JournalSection />
        <JourneyGuide />
      </main>
      <LandingFooter user={user} loading={isLoading} />
    </div>
  );
}
