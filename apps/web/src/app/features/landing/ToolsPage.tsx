import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { AppLinks } from '../../components/AppLinks';
import { LangToggle, useLang } from '../../i18n/LanguageContext';
import { PrivacyChoices } from '../tracking/PrivacyChoices';
import { CalculatorDirectory } from './calculators/CalculatorDirectory';
import { CalculatorSheet } from './calculators/CalculatorSheet';
import { calculatorGuide, calculators, toolsGuide } from './calculators/catalog';
import { breadcrumbs } from './search-identity';
import { usePublicPage } from './use-public-page';
import Tools from './Tools';
import './landing.css';
import './public-document.css';
import './calculators/calculators.css';

export default function ToolsPage() {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const { slug } = useParams();
  const spec = calculators.find((item) => item.slug === slug);
  const missing = Boolean(slug && !spec);
  const page = spec ? calculatorGuide(spec, ar) : toolsGuide(ar);
  usePublicPage(page, missing);
  useEffect(() => {
    if (window.scrollY) window.scrollTo(0, 0);
  }, [slug]);
  return (
    <div dir={dir} lang={lang} className="bm bm-calc">
      <header>
        <div className="bm-wrap">
          <Link className="bm-brand" to="/">
            <img width="44" height="44" alt="" src="/bamrak/mark.svg" />
            <b>{ar ? 'بأمرك' : 'BAmrak'}</b>
          </Link>
          <AppLinks />
          <LangToggle />
        </div>
      </header>
      <main className="bm-wrap">
        {missing ? (
          <section className="bm-section">
            <h1>{ar ? 'الحاسبة غير متاحة' : 'Calculator unavailable'}</h1>
            <Link to="/tools" className="bm-button">
              {page.heading}
            </Link>
          </section>
        ) : spec ? (
          <>
            <nav className="bm-trail" aria-label={ar ? 'مسار الصفحة' : 'Breadcrumbs'}>
              {breadcrumbs(page, ar).map(({ label, href }) =>
                href === page.path ? (
                  <span key={href} aria-current="page">
                    {page.heading}
                  </span>
                ) : (
                  <Link key={href} to={href}>
                    {label}
                  </Link>
                ),
              )}
            </nav>
            <CalculatorSheet key={spec.slug} spec={spec} page={page} />
            <div className="bm-reading">
              {page.sections.map(({ heading, text }) => (
                <section key={heading}>
                  <h2>{heading}</h2>
                  <p>{text}</p>
                </section>
              ))}
            </div>
            <nav className="bm-topics" aria-label={ar ? 'روابط مفيدة' : 'Related pages'}>
              {page.links.map(({ href, label }) => (
                <Link key={href} to={href}>
                  {label}
                </Link>
              ))}
            </nav>
          </>
        ) : (
          <>
            <CalculatorDirectory page={page} />
            <section className="bm-tools">
              <h2>{ar ? 'حسابات سريعة للمهنيين' : 'Quick worksheets for professionals'}</h2>
              <Tools />
            </section>
          </>
        )}
      </main>
      <footer className="bm-wrap">
        <Link to="/guides">{ar ? 'مدوّنة بأمرك' : 'BAmrak guides'}</Link>
        <PrivacyChoices />
      </footer>
    </div>
  );
}
