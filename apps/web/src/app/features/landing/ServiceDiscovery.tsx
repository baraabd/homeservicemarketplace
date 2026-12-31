import { Link, useSearchParams } from 'react-router';
import { CatalogPages } from '../../components/CatalogPages';
import { catalogPage } from '../../components/catalog-page';
import { homeCopy } from './search-identity';
import { usePublicPage } from './use-public-page';
import { useRef, useState } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { useIdentityState } from '../../../lib/use-identity-state';
import { useLang } from '../../i18n/LanguageContext';
import { ServiceArtwork } from '../../components/home/ServiceArtwork';
import { matchServices } from '../../components/home/service-matches';
import { useStartRequest } from './request-entry';
import './discovery.css';
import { getIntendedApp } from '../../../lib/intended-app';
import { useAuth } from '../../../lib/auth-provider';
import { isTechnicalOnlySession } from '../../../lib/technical-access';
import { LandingHero } from './LandingHero';
import { LandingActivity } from './LandingActivity';
import { serviceLabel } from './service-examples';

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

type Props = { signedIn: boolean; blocked: boolean; loading: boolean };

export function ServiceDiscovery({ signedIn, blocked, loading }: Props) {
  const { lang, t } = useLang();
  const ar = lang === 'ar';
  const { user } = useAuth();
  const [choice, setChoice] = useState(() => getIntendedApp());
  const professional =
    choice === 'provider' ||
    (choice === null && !!user?.roles?.includes('provider') && !user.roles.includes('customer'));
  const identity = user?.id ?? 'guest';
  const [tradeId, setTradeId] = useIdentityState(identity, '');
  const [query, setQuery] = useIdentityState(identity, '');
  const [group, setGroup] = useIdentityState(identity, '');
  const [params, setParams] = useSearchParams();
  const title = useRef<HTMLHeadingElement>(null);
  const catalog = useServiceCategories();
  const start = useStartRequest(signedIn);
  const text = professional ? '' : query.trim();
  const label = (item: Service) => serviceLabel(item, ar);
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
  const copy = homeCopy(ar);
  usePublicPage({
    title: copy.title + (view.page > 1 ? ' · ' + view.page : ''),
    description: copy.description,
    path: '/' + pagePath(view.page),
  });
  const disabled = loading || (professional ? isTechnicalOnlySession(user?.roles) : blocked);
  // Returning professionals see their own work before any illustrative jobs.
  const trade =
    services.find((s) => s.id === tradeId) ??
    (user?.roles.includes('provider') ? undefined : services[0]);
  const selectTrade = (service: Service) => setTradeId(service.id);
  const selectTile = (service: Service) => {
    if (!professional) return choose(service);
    selectTrade(service);
    document.getElementById('bm-title')?.focus({ preventScroll: true });
    document.getElementById('bm-title')?.scrollIntoView({ block: 'start' });
  };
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
      <LandingHero
        key={identity}
        ar={ar}
        intro={copy.intro}
        services={services}
        featured={featured}
        matches={matches}
        query={query}
        pending={catalog.isPending}
        blocked={blocked}
        loading={loading}
        trade={trade}
        onTrade={selectTrade}
        professional={professional}
        onSwitch={(pro) => {
          setChoice(pro ? 'provider' : 'seeker');
          setGroup('');
          resetPage();
        }}
        onChange={updateQuery}
        onChoose={choose}
        onSubmit={submit}
      />
      <LandingActivity lang={lang} />
      <section className="bm-wrap bm-section" id="services" aria-labelledby="bm-services">
        <div className="bm-heading">
          <h2 tabIndex={-1} ref={title} id="bm-services">
            {professional
              ? ar
                ? 'اختر تخصّصك'
                : 'Choose your trade'
              : text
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
            {!professional && !results.length && (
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
                <div key={item.id} className="bm-service-card">
                  <button
                    className="bm-tile"
                    type="button"
                    data-testid={`service-${item.slug}`}
                    disabled={disabled}
                    onClick={() => selectTile(item)}
                  >
                    <ArrowUpRight className="bm-arrow" size={17} aria-hidden />
                    <ServiceArtwork slug={item.slug} />
                    <strong>{label(item)}</strong>
                  </button>
                  <Link
                    className="bm-service-details"
                    to={'/services/' + item.slug}
                    aria-label={(ar ? 'تفاصيل ' : 'About ') + label(item)}
                  >
                    {ar ? 'تفاصيل' : 'About'}
                    <ArrowUpRight size={14} className="bm-arrow" aria-hidden />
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
