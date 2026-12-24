import { Link } from 'react-router';
import { useLang } from '../i18n/LanguageContext';

type Props = { page: number; pages: number } & (
  | { href: (n: number) => string; select?: never }
  | { select: (n: number) => void; href?: never }
);
export function CatalogPages({ page, pages, href, select }: Props) {
  const ar = useLang().lang === 'ar';
  if (pages < 2) return null;
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((n) => n > 0 && n <= pages)
    .sort((a, b) => a - b);
  return (
    <nav
      aria-label={ar ? 'صفحات الخدمات' : 'Service pages'}
      className="my-5 flex flex-wrap items-center justify-center gap-2"
    >
      {numbers.map((n, i) => {
        const props = {
          'aria-current': n === page ? ('page' as const) : undefined,
          'aria-label': (ar ? 'صفحة ' : 'Page ') + n,
          className:
            'inline-grid size-11 place-items-center rounded-xl font-bold ' +
            (n === page
              ? 'bg-blue-700 text-white'
              : 'bg-slate-100 text-slate-900 hover:bg-blue-100'),
        };
        return (
          <span className="flex items-center gap-2" key={n}>
            {n - numbers[i - 1] > 1 && '…'}
            {href ? (
              <Link {...props} to={href(n)}>
                {n}
              </Link>
            ) : (
              <button type="button" {...props} onClick={() => select(n)}>
                {n}
              </button>
            )}
          </span>
        );
      })}
    </nav>
  );
}
