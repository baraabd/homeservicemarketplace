import { Link, useSearchParams } from 'react-router';
import { CatalogPages } from '../../components/CatalogPages';
import { catalogPage } from '../../components/catalog-page';
import { usePublicPage } from './use-public-page';
import { useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Search, X } from 'lucide-react';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { useLang } from '../../i18n/LanguageContext';
import { ServiceArtwork } from '../../components/home/ServiceArtwork';
import { matchServices } from '../../components/home/service-matches';
import { useStartRequest } from './request-entry';
import './discovery.css';

const highlights = [
  'ac-repair',
  'plumbing',
  'electrical',
  'cleaning',
  'carpentry',
  'painting',
  'appliance-repair',
  'flooring',
];
const shortcuts = ['ac-repair', 'electrical', 'painting', 'plumbing'];
type Props = { signedIn: boolean; blocked: boolean; loading: boolean };

export function ServiceDiscovery({ signedIn, blocked, loading }: Props) {
  const { lang, t } = useLang();
  const ar = lang === 'ar';
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [params, setParams] = useSearchParams();
  const title = useRef<HTMLHeadingElement>(null);
  const catalog = useServiceCategories();
  const start = useStartRequest(signedIn);
  const text = query.trim();
  const label = (item: Service) =>
    ar ? item.labelAr || item.labelEn : item.labelEn || item.labelAr;
  const items = catalog.data ?? [];
  const leaves = items.filter((item) => item.isLeaf);
  const groups = items.filter(
    (item) => !item.isLeaf && leaves.some((leaf) => leaf.parentId === item.id),
  );
  const featured = highlights.flatMap((slug) => leaves.filter((item) => item.slug === slug));
  const services = [...featured, ...leaves.filter((item) => !highlights.includes(item.slug))];
  const matches = text ? matchServices(services, text) : services;
  const results = matches.filter((item) => !group || item.parentId === group);
  const view = catalogPage(results, Number(params.get('page')));
  const pagePath = (n: number) => (n === 1 ? '' : '?page=' + n);
  const resetPage = () => {
    if (params.has('page')) {
      const next = new URLSearchParams(params);
      next.delete('page');
      setParams(next, { replace: true });
    }
  };
  usePublicPage(
    (ar ? 'خدمات منزلية | بأمرك' : 'Home services | BAmrak') +
      (view.page > 1 ? ' · ' + view.page : ''),
    ar
      ? 'اختر الخدمة وقارن عروض المهنيين قبل الحجز.'
      : 'Browse services and compare professional offers before booking.',
    '/' + pagePath(view.page),
  );
  const disabled = loading || blocked;
  const choose = (item: Service) => start(label(item), item.id, text);
  const updateQuery = (value: string) => {
    setQuery(value);
    setGroup('');
    resetPage();
  };
  const submit = () => {
    // When multiple specialties match, let the customer decide.
    if (text && matches.length === 1) return choose(matches[0]);
    setGroup('');
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'start' });
  };
  return (
    <>
      <section className="bm-hero" aria-labelledby="bm-title">
        <div className="bm-wrap bm-stage">
          <div className="bm-intro">
            <span className="bm-eyebrow">
              <i />
              {signedIn
                ? ar
                  ? 'خدمات منزلية'
                  : 'Home services'
                : ar
                  ? 'ابدأ طلبك دون تسجيل'
                  : 'Start without signing up'}
            </span>
            <h1 id="bm-title">
              {ar ? 'صيانة بيتك،' : 'Home repairs,'}
              <br />
              <em>
                {ar ? 'بأمرك' : 'your way'}
                <svg viewBox="0 0 174 14" preserveAspectRatio="none" aria-hidden>
                  <path d="M1 12C40 -2 127 -3 173 8C141 6 84 4 25 12L37 9Z" fill="currentColor" />
                </svg>
              </em>
              {ar ? ' وعلى أصولها' : '.'}
            </h1>
            <p>
              {ar
                ? 'صِف ما يحتاجه منزلك، وقارن عروض المهنيين واختر السعر والموعد المناسبين لك.'
                : 'Tell us what needs fixing. Compare offers from professionals and choose a price and time that work for you.'}
            </p>
            <form
              className="bm-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <Search size={21} aria-hidden />
              <input
                aria-label={
                  ar ? 'ابحث عن خدمة أو صِف المشكلة' : 'Find a service or describe a problem'
                }
                value={query}
                onChange={(e) => updateQuery(e.target.value)}
                placeholder={ar ? 'مثلاً، تسريب تحت المجلى…' : 'e.g. A leaking sink…'}
                maxLength={500}
                enterKeyHint="search"
              />
              {query && (
                <button
                  type="button"
                  className="bm-clear"
                  aria-label={ar ? 'مسح البحث' : 'Clear search'}
                  onClick={() => updateQuery('')}
                >
                  <X size={18} />
                </button>
              )}
              <button type="submit" className="bm-button bm-orange" disabled={disabled}>
                {ar ? 'اطلب خدمة' : 'Get offers'}
                <ArrowRight size={18} className="bm-arrow" aria-hidden />
              </button>
            </form>
            {blocked && (
              <p role="status">
                {ar ? 'طلب الخدمات غير متاح لهذا الحساب.' : 'This account cannot request services.'}
              </p>
            )}
            <div className="bm-chips" aria-live="polite">
              {text && !matches.length && !catalog.isPending && (
                <span>{ar ? 'اختر التخصص المناسب أدناه' : 'Choose a specialty below'}</span>
              )}
              {!text && !!featured.length && <span>{ar ? 'اختصارات' : 'Try'}</span>}
              {(text ? matches : featured).slice(0, 4).map((item) => (
                <button
                  type="button"
                  key={item.id}
                  disabled={disabled}
                  onClick={() => choose(item)}
                >
                  {label(item)}
                </button>
              ))}
            </div>
          </div>
          <div className="bm-villa">
            <div className="bm-orbit" />
            <img alt="" src="/bamrak/villa.webp" width="980" height="980" />
            {shortcuts.map((slug, index) => {
              const item = featured.find((row) => row.slug === slug);
              const className = 'bm-float bm-float-' + index;
              return item ? (
                <button
                  type="button"
                  disabled={disabled}
                  key={slug}
                  className={className}
                  aria-label={label(item)}
                  onClick={() => choose(item)}
                >
                  <ServiceArtwork slug={slug} size={32} />
                </button>
              ) : null;
            })}
          </div>
        </div>
      </section>
      <section className="bm-wrap bm-section" id="services" aria-labelledby="bm-services">
        <div className="bm-heading">
          <h2 tabIndex={-1} ref={title} id="bm-services">
            {text
              ? ar
                ? 'نتائج البحث'
                : 'Search results'
              : ar
                ? 'خدماتنا المنزلية'
                : 'Home services'}
          </h2>
          {!!groups.length && (
            <div className="bm-tabs">
              <button
                type="button"
                aria-pressed={!group}
                onClick={() => {
                  setGroup('');
                  resetPage();
                }}
              >
                {ar ? 'الكل' : 'All'}
              </button>
              {groups.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={group === item.id}
                  onClick={() => {
                    resetPage();
                    setGroup(item.id);
                  }}
                >
                  {label(item)}
                </button>
              ))}
            </div>
          )}
        </div>
        {catalog.isPending ? (
          <div
            className="bm-grid"
            role="status"
            aria-label={ar ? 'تحميل الخدمات' : 'Loading services'}
          >
            {highlights.map((slug) => (
              <span className="bm-tile" key={slug} />
            ))}
          </div>
        ) : catalog.isError || !services.length ? (
          <div className="bm-notice" role="status">
            {ar ? 'الخدمات غير متاحة حاليًا.' : 'Services are unavailable right now.'}
            <button onClick={() => void catalog.refetch()} disabled={catalog.isFetching}>
              {t('retry')}
            </button>
          </div>
        ) : (
          <>
            {!results.length && (
              <div className="bm-notice" role="status">
                {ar
                  ? 'لم نجد تطابقًا. اختر تخصصًا واحتفظ بوصفك.'
                  : 'No match. Choose a specialty and keep your description.'}
                <button disabled={disabled} onClick={() => start('General', null, text)}>
                  {ar ? 'اختيار التخصص' : 'Choose specialty'}
                </button>
              </div>
            )}
            <div className="bm-grid">
              {view.items.map((item) => (
                <div key={item.id} className="grid gap-1 text-center">
                  <button
                    className="bm-tile"
                    type="button"
                    data-testid={`service-${item.slug}`}
                    disabled={disabled}
                    onClick={() => choose(item)}
                  >
                    <ArrowUpRight className="bm-arrow" size={17} aria-hidden />
                    <ServiceArtwork slug={item.slug} />
                    <strong>{label(item)}</strong>
                  </button>
                  <Link
                    className="py-2 text-sm font-bold text-blue-800 underline"
                    to={'/services/' + item.slug}
                  >
                    {ar ? 'تفاصيل ' : 'About '}
                    {label(item)}
                  </Link>
                </div>
              ))}
            </div>
            {text && (
              <button type="button" className="bm-more" onClick={() => updateQuery('')}>
                {ar ? 'مسح البحث' : 'Clear search'}
                <X size={16} />
              </button>
            )}
            <CatalogPages
              page={view.page}
              pages={view.pages}
              href={(n) => (pagePath(n) || '?') + '#services'}
            />
          </>
        )}
      </section>
    </>
  );
}
