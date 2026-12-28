import { Link } from 'react-router';
import { dataUse, deletionCopy, deletionPath } from '../copy/data-use';
import type { LegalLang } from '../copy/legal-navigation.copy';

export function PrivacyGuide({ lang, showLinks }: { lang: LegalLang; showLinks: boolean }) {
  const guide = dataUse[lang];
  return (
    <aside className="rounded-2xl border border-sky-200 bg-sky-50 px-4 text-slate-900 dark:border-sky-800 dark:bg-slate-900 dark:text-slate-100">
      <details>
        <summary className="min-h-12 cursor-pointer py-3 font-bold focus-visible:outline-2">
          {guide.title}
        </summary>
        <dl className="space-y-4 pb-4 text-sm leading-6">
          {Object.values(guide.topics).map(([title, body]) => (
            <div key={title}>
              <dt className="font-bold">{title}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
      </details>
      {showLinks && (
        <Link
          className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline-2"
          to={deletionPath}
        >
          {deletionCopy[lang].title}
        </Link>
      )}
    </aside>
  );
}
