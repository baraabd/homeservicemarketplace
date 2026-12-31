import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useLang } from '../../i18n/LanguageContext';

const Latest = lazy(async () => ({
  default: (await import('../editorial/PublishedGuides')).LandingJournal,
}));

export function JournalSection() {
  const ar = useLang().lang === 'ar';
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState<boolean>(
    () => typeof window !== 'undefined' && !window.IntersectionObserver,
  );
  useEffect(() => {
    const target = section.current;
    if (!target || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          observer.disconnect();
          setVisible(true);
        }
      },
      { rootMargin: '500px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      id="journal"
      className="bm-wrap bm-section bm-journal"
      ref={section}
      aria-labelledby="bm-journal-heading"
    >
      <div>
        <h2 id="bm-journal-heading">{ar ? 'مدوّنة بأمرك' : 'BAmrak journal'}</h2>
        <Link to="/guides">
          {ar ? 'كل المقالات' : 'All articles'} <span aria-hidden>{ar ? '←' : '→'}</span>
        </Link>
      </div>
      <div className="bm-journal-space">
        {visible && (
          <Suspense fallback={null}>
            <Latest />
          </Suspense>
        )}
      </div>
    </section>
  );
}
