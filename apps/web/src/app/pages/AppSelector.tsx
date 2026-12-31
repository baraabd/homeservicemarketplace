import { PrivacyChoices } from '../features/tracking/PrivacyChoices';
import { nativeRuntime } from '../../runtime/environment';
import { useRef, useState } from 'react';
import { BriefcaseBusiness, CircleUserRound, MapPin, Menu, X } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../lib/auth-provider';
import { setIntendedApp } from '../../lib/intended-app';
import { marketplaceEntry } from '../features/landing/app-entry';
import { LangToggle, useLang } from '../i18n/LanguageContext';
import {
  LEGAL_PAGE_IDS,
  LEGAL_PAGE_TITLES,
  legalPath,
} from '../features/legal/copy/legal-navigation.copy';
import { AppAccess } from '../features/landing/AppAccess';
import { ServiceDiscovery } from '../features/landing/ServiceDiscovery';
import { PublicProfessionals } from '../features/landing/PublicProfessionals';
import { JournalSection } from '../features/landing/JournalSection';
import { JourneyGuide } from '../features/landing/JourneyGuide';
import '../features/landing/landing.css';

import { storeLinks } from '../features/landing/app-destinations';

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
  const stores = storeLinks(professional && !customer ? 'provider' : 'seeker');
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
      <footer className="market-footer" data-testid="app-cards-secondary">
        <div className="bm-wrap">
          <div className="market-links">
            <section>
              <h3>{ar ? 'عن بأمرك' : 'About BAmrak'}</h3>
              <Link to="/about">{ar ? 'من نحن' : 'About us'}</Link>
              <Link to="/press">{ar ? 'المركز الإعلامي' : 'Press room'}</Link>
              <a href="#how">{ar ? 'كيف يعمل؟' : 'How it works'}</a>
              <a href="#apps">{ar ? 'حسابك' : 'Your account'}</a>
              {!nativeRuntime && (
                <>
                  <Link
                    data-testid="app-card-admin"
                    to="/admin"
                    onClick={() => setIntendedApp('admin')}
                  >
                    {ar ? 'الإدارة' : 'Administration'}
                  </Link>
                  <Link to="/technical/login">
                    {ar ? 'دخول الفريق التقني' : 'Technical team sign-in'}
                  </Link>
                </>
              )}
            </section>
            <section>
              <h3>{ar ? 'الموارد' : 'Resources'}</h3>
              <Link to="/tools">{ar ? 'أدوات مفيدة' : 'Useful tools'}</Link>
              <Link to="/about">{ar ? 'من نحن' : 'About us'}</Link>
              <Link to="/press">{ar ? 'المركز الإعلامي' : 'Press room'}</Link>
              <Link to="/cities">{ar ? 'دليل المدن' : 'City guides'}</Link>
              <Link to="/guides">{ar ? 'المدوّنة والأدلة' : 'Blog and guides'}</Link>
              <Link to="/faq">{ar ? 'الأسئلة الشائعة' : 'FAQ'}</Link>
            </section>
            {showProfessional && (
              <section>
                <h3>{ar ? 'للمهنيين' : 'For professionals'}</h3>
                <Link to="/explore/pro">
                  {nativeRuntime
                    ? ar
                      ? 'مزايا العمل'
                      : 'Professional benefits'
                    : ar
                      ? 'مزايا العمل والباقات'
                      : 'Benefits and plans'}
                </Link>
                <Link
                  to={user ? '/provider' : '/explore/pro'}
                  onClick={() => setIntendedApp('provider')}
                >
                  {ar ? 'قسم المهني' : 'Professional area'}
                </Link>
              </section>
            )}
            <section>
              <h3>{ar ? 'لأصحاب المنازل' : 'For homeowners'}</h3>
              <a href="#services">{ar ? 'تصفّح الخدمات' : 'Browse services'}</a>
              <a href="#professionals">{ar ? 'دليل المهنيين' : 'Find professionals'}</a>
              {!blocked && (
                <Link to={user ? '/home' : '/explore'} onClick={() => setIntendedApp('seeker')}>
                  {ar ? 'قسم العميل' : 'Customer area'}
                </Link>
              )}
            </section>
            {!nativeRuntime && (
              <section>
                <h3>{ar ? 'احصل على التطبيق' : 'Get the app'}</h3>
                <Link to="/apps/customer">{ar ? 'دليل العميل' : 'Customer guide'}</Link>
                <Link to="/apps/professional">{ar ? 'دليل المهني' : 'Professional guide'}</Link>
                {stores.length ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {stores.map(({ url, label, onClick }) => (
                      <a key={url} className="market-badge" href={url} onClick={onClick}>
                        {label}
                      </a>
                    ))}
                  </div>
                ) : (
                  <a href="#apps">{ar ? 'استخدم الويب' : 'Use the web'}</a>
                )}
              </section>
            )}
          </div>
          <div className="market-legal">
            <a href="#start" className="inline-flex items-center gap-2 text-xl font-black">
              <img src="/bamrak/mark.svg" width="56" height="56" alt="" />
              {ar ? 'بأمرك' : 'BAmrak'}
            </a>
            <div>
              <nav
                className="flex flex-wrap gap-x-4"
                aria-label={ar ? 'المعلومات القانونية والتواصل' : 'Legal and contact'}
              >
                {LEGAL_PAGE_IDS.map((id) => (
                  <Link key={id} to={legalPath(id)}>
                    {LEGAL_PAGE_TITLES[id][lang]}
                  </Link>
                ))}
              </nav>
              <small>
                © {new Date().getFullYear()}{' '}
                {ar ? 'جميع الحقوق محفوظة لتطبيق بأمرك' : 'BAmrak. All rights reserved.'}
              </small>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
