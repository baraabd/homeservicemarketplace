import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router';
import { BrandMark } from '../../components/BrandMark';
import { LangToggle, useLang } from '../../i18n/LanguageContext';
import { PrivacyChoices } from '../tracking/PrivacyChoices';
import { breadcrumbs, type SearchPage } from './search-identity';
import { usePublicPage } from './use-public-page';
import './landing.css';
import './public-document.css';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  return (
    <div dir={dir} lang={lang} className="bm bm-document">
      <header>
        <div className="bm-read">
          <Link to="/" className="bm-home">
            <BrandMark />
            {ar ? 'بأمرك' : 'BAmrak'}
          </Link>
          <LangToggle />
        </div>
      </header>
      <main className="bm-read">{children}</main>
      <footer className="bm-read">
        <Link to="/">{ar ? 'الرئيسية' : 'Home'}</Link>
        <Link to="/legal/contact">{ar ? 'تواصل معنا' : 'Contact'}</Link>
        <PrivacyChoices />
      </footer>
    </div>
  );
}

export function PublicDocument({ page, children }: { page: SearchPage; children?: ReactNode }) {
  const ar = useLang().lang === 'ar';
  usePublicPage(page);
  const pathname = page.path.split('?')[0];
  useEffect(() => {
    if (!window.location.hash && window.scrollY) window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <nav className="bm-trail" aria-label={ar ? 'مسار الصفحة' : 'Breadcrumbs'}>
        {breadcrumbs(page, ar).map((link) =>
          link.href === page.path ? (
            <span aria-current="page" key={link.href}>
              {link.label}
            </span>
          ) : (
            <Link to={link.href} key={link.href}>
              {link.label}
            </Link>
          ),
        )}
      </nav>
      <div className="bm-lead">
        <h1>{page.heading}</h1>
        <p>{page.description}</p>
      </div>
      {children}
      <div className="bm-reading">
        {page.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            <p>{section.text}</p>
          </section>
        ))}
      </div>
      <nav className="bm-topics" aria-label={ar ? 'روابط مفيدة' : 'Related pages'}>
        {page.links.map(({ href, label }) =>
          href.startsWith('/') && !href.endsWith('.svg') ? (
            <Link key={href} to={href}>
              {label}
            </Link>
          ) : (
            <a key={href} href={href} rel="noreferrer">
              {label}
            </a>
          ),
        )}
      </nav>
    </>
  );
}
