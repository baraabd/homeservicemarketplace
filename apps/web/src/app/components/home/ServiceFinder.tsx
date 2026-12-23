import { Link } from 'react-router';
import type { RootContext } from '../../Root';
import {
  ArrowRight,
  ChevronRight,
  Hammer,
  PaintBucket,
  Sparkles,
  Wind,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useServiceCategories } from '../../../lib/use-service-categories';
import { useLang } from '../../i18n/LanguageContext';
import { ServiceCategoryCard } from '../ds/ServiceCategoryCard';
import { matchServices } from './service-matches';

// Keep visual choices local and fall back to the catalog icon for new specialties.
const SERVICE_ICON_MAP: Record<
  string,
  { icon: React.ReactNode; iconBg: string; iconColor: string }
> = {
  plumbing: { icon: <Wrench size={22} />, iconBg: 'bg-blue-100', iconColor: 'text-blue-600' },
  'ac-repair': { icon: <Wind size={22} />, iconBg: 'bg-cyan-100', iconColor: 'text-cyan-600' },
  carpentry: {
    icon: <Hammer size={22} />,
    iconBg: 'bg-orange-100',
    iconColor: 'text-orange-700',
  },
  cleaning: {
    icon: <Sparkles size={22} />,
    iconBg: 'bg-green-100',
    iconColor: 'text-green-600',
  },
  electrical: { icon: <Zap size={22} />, iconBg: 'bg-amber-100', iconColor: 'text-amber-600' },
  painting: {
    icon: <PaintBucket size={22} />,
    iconBg: 'bg-purple-100',
    iconColor: 'text-purple-600',
  },
};
const SERVICE_ICON_FALLBACK = {
  icon: <Wrench size={22} />,
  iconBg: 'bg-slate-100',
  iconColor: 'text-slate-600',
};

interface ServiceFinderProps {
  onServiceSelect: RootContext['openWizard'];
  search: string;
  setSearch: (value: string) => void;
  canPost?: boolean;
  guest?: boolean;
}

/** Only reads public catalog data. Account-specific state stays in HomeScreen. */
export function ServiceFinder({
  onServiceSelect,
  search,
  setSearch,
  canPost = true,
  guest = false,
}: ServiceFinderProps) {
  const { lang, t } = useLang();
  const catalog = useServiceCategories();
  const specialties = (catalog.data ?? []).filter((category) => category.isLeaf);
  const matches = guest ? matchServices(specialties, search) : specialties;
  const results = matches.length > 0 ? matches : specialties;
  const ar = lang === 'ar';
  return (
    <>
      <div
        hidden={!canPost}
        className="relative overflow-hidden bg-gradient-to-br from-amber-500 via-amber-500 to-orange-600 mx-4 mt-4 rounded-3xl p-5 text-amber-950"
      >
        <div className="absolute -top-8 -end-8 w-36 h-36 rounded-full bg-white/10" />
        <div className="absolute -bottom-6 start-4 w-28 h-28 rounded-full bg-orange-600/30" />
        <div className="relative">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 border border-white/30 mb-3 text-xs font-semibold">
            <Sparkles size={14} aria-hidden />
            {guest ? (ar ? 'تصفّح دون حساب' : 'Browse without an account') : t('aiPowered')}
          </div>
          <h2 className="mb-1 text-xl font-extrabold leading-tight">{t('whatDoYouNeed')}</h2>
          <p className="mb-4 text-sm font-medium">
            {guest
              ? ar
                ? 'اختر خدمة أو صِف المشكلة. سنطلب منك تأكيد حسابك قبل إرسال الطلب.'
                : 'Choose a service or describe the issue. We’ll ask you to verify your account before sending the request.'
              : t('searchDesc')}
          </p>
          <form
            role="search"
            className="bg-white rounded-2xl ps-3 pe-1 flex items-center gap-1 shadow-lg focus-within:ring-2 focus-within:ring-slate-800"
            onSubmit={(event) => {
              event.preventDefault();
              if (canPost && search.trim()) onServiceSelect(search.trim());
            }}
          >
            {!search && <Sparkles size={16} className="text-amber-500 shrink-0" aria-hidden />}
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('whatDoYouNeed')}
              enterKeyHint="go"
              className="min-w-0 flex-1 min-h-12 bg-transparent text-base text-slate-800 placeholder-slate-500 outline-none"
            />
            {search && (
              <button
                type="button"
                aria-label={ar ? 'مسح البحث' : 'Clear search'}
                onClick={() => setSearch('')}
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-slate-600"
              >
                <X size={18} aria-hidden />
              </button>
            )}
            {search.trim() && (
              <button
                type="submit"
                aria-label={ar ? 'متابعة بالوصف' : 'Continue with description'}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-950"
              >
                <ArrowRight className="rtl:rotate-180" size={20} aria-hidden />
              </button>
            )}
          </form>
        </div>
      </div>
      {/* Services */}
      <div hidden={!canPost} className="px-4 mt-5">
        <div className="flex items-center justify-between mb-3.5">
          <h3
            className="text-slate-900 dark:text-white"
            style={{ fontSize: '16px', fontWeight: 700 }}
          >
            {t('services')}
          </h3>
          <Link
            to={guest ? '/explore/directory' : '/home/directory'}
            className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-amber-100 px-3 text-xs font-bold text-amber-950"
          >
            {lang === 'ar' ? 'دليل المهنيين في سوريا' : 'Syria provider directory'}
            <ChevronRight className="rtl:rotate-180" size={16} aria-hidden="true" />
          </Link>
        </div>
        {catalog.isPending && <p role="status">{t('servicesLoading')}</p>}
        {catalog.isError && (
          <div role="alert">
            {t('servicesUnavailable')}{' '}
            <button type="button" className="underline" onClick={() => void catalog.refetch()}>
              {t('retry')}
            </button>
          </div>
        )}
        {catalog.isSuccess && specialties.length === 0 && <p role="status">{t('servicesEmpty')}</p>}
        {guest && specialties.length > 0 && search.trim() && (
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300" role="status">
            {matches.length
              ? (lang === 'ar' ? 'خدمات مطابقة' : 'Matching services') + ' (' + matches.length + ')'
              : lang === 'ar'
                ? 'لم نجد تطابقًا. اختر من جميع الخدمات أو تابع بالوصف الذي كتبته.'
                : 'No matches. Browse all services or continue with your description.'}
          </p>
        )}
        <div className="grid grid-cols-3 gap-3" data-testid="service-categories-grid">
          {results.map((c) => {
            const visual = SERVICE_ICON_MAP[c.slug] ?? {
              ...SERVICE_ICON_FALLBACK,
              icon: c.icon ? (
                <span className="text-[22px]" aria-hidden>
                  {c.icon}
                </span>
              ) : (
                SERVICE_ICON_FALLBACK.icon
              ),
            };
            const label = lang === 'ar' ? c.labelAr : c.labelEn;
            return (
              <ServiceCategoryCard
                key={c.id}
                icon={visual.icon}
                label={label}
                iconBg={visual.iconBg}
                iconColor={visual.iconColor}
                onClick={() => {
                  if (guest && search.trim())
                    onServiceSelect(label, c.id, undefined, search.trim());
                  else onServiceSelect(label, c.id);
                }}
              />
            );
          })}
        </div>
      </div>
    </>
  );
}
