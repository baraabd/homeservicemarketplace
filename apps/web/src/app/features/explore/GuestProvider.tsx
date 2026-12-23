import type { PublicAnnualPlan } from '@homeservicemarketplace/contracts';
import { useQuery } from '@tanstack/react-query';
import { BriefcaseBusiness, Calculator, ChevronDown, MapPin, Send } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import { planName, usd } from '../annual-plans/display';
import { planBenefits } from '../annual-plans/plan-benefits';
import TileCalculator from '../provider-tools/TileCalculator';
import {
  ProviderButton,
  ProviderCard,
  ProviderContainer,
  ProviderPageHeader,
  ProviderSection,
  ProviderStickyActions,
} from '../provider-ui';
import { authLink } from './auth-link';
import { GuestHeader } from './GuestHeader';

function PublicPlans() {
  const { lang, t } = useLang();
  const ar = lang === 'ar';
  const plans = useQuery({
    queryKey: ['services', 'annual-plans'],
    queryFn: async ({ signal }) =>
      (
        await api.get<PublicAnnualPlan[]>('/v1/services/annual-plans', {
          signal,
          withCredentials: false,
        })
      ).data,
    staleTime: 60_000,
    retry: false,
  });

  if (plans.isSuccess && !plans.data.length) return null;
  return (
    <ProviderSection title={ar ? 'قارن الباقات السنوية' : 'Compare annual plans'}>
      {plans.isPending && <p role="status">{ar ? 'جارٍ تحميل الباقات…' : 'Loading plans…'}</p>}
      {plans.isError && (
        <div role="alert" className="flex items-center justify-between gap-2 text-pv-body">
          {ar ? 'تعذّر تحميل الباقات.' : 'Could not load plans.'}
          <ProviderButton tone="secondary" onClick={() => void plans.refetch()}>
            {t('retry')}
          </ProviderButton>
        </div>
      )}
      {plans.data?.map((plan) => (
        <ProviderCard key={plan.code}>
          <details className="group">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-pv-heading font-bold">
              <bdi className="min-w-0 flex-1 break-words">{planName(plan, lang)}</bdi>
              <bdi dir="ltr" className="text-pv-accent">
                {usd(plan.annualPriceUsd)}
              </bdi>
              <ChevronDown size={18} className="shrink-0 group-open:rotate-180" aria-hidden />
            </summary>
            <dl className="divide-y divide-pv-border border-t border-pv-border px-4 text-pv-body">
              {planBenefits(plan, lang).map(({ label, value }) => (
                <div key={label} className="flex items-center justify-between gap-4 py-2">
                  <dt className="text-pv-muted">{label}</dt>
                  <dd className="text-end font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        </ProviderCard>
      ))}
      {plans.isSuccess && (
        <p className="text-pv-label text-pv-muted">
          {ar
            ? 'الأسعار بالدولار الأمريكي للسنة. يعتمد توفّر الباقات على منطقة عملك وحالة حسابك.'
            : 'Annual prices in USD. Availability depends on your service area and account status.'}
        </p>
      )}
    </ProviderSection>
  );
}

export default function GuestProvider() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const benefits = [
    { icon: MapPin, label: ar ? 'استعرض الطلبات في نطاق عملك' : 'Find requests in your area' },
    { icon: Send, label: ar ? 'حدّد سعرك وأرسل عروضك' : 'Set your price and send offers' },
    {
      icon: BriefcaseBusiness,
      label: ar ? 'تابع حجوزاتك وتواصل مع العملاء' : 'Manage bookings and message customers',
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-pv-bg text-pv-text">
      <GuestHeader app="provider" />
      <main className="flex-1">
        <ProviderContainer className="space-y-5 py-5">
          <ProviderPageHeader
            title={ar ? 'لبّينا للمهنيين' : 'Labbena for professionals'}
            subtitle={
              ar
                ? 'جرّب أدوات المهنة وقارن الباقات دون تسجيل. بعد إنشاء حسابك واعتماد ملفك المهني يمكنك البدء بالعمل.'
                : 'Try the tools and compare plans without an account. Register and get your profile approved to start working.'
            }
          />
          <ProviderCard className="p-4">
            <ul className="space-y-3">
              {benefits.map(({ icon: Icon, label }) => (
                <li className="flex items-center gap-3 text-pv-body font-semibold" key={label}>
                  <span className="rounded-xl bg-pv-accent-subtle p-2 text-pv-accent">
                    <Icon size={18} aria-hidden />
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </ProviderCard>
          <details className="group space-y-3">
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl bg-pv-accent-subtle p-4 text-pv-heading font-bold text-pv-accent">
              <Calculator size={22} aria-hidden />
              <span className="flex-1">{ar ? 'حاسبة البلاط والسيراميك' : 'Tile calculator'}</span>
              <ChevronDown size={18} className="shrink-0 group-open:rotate-180" aria-hidden />
            </summary>
            <TileCalculator />
          </details>
          <PublicPlans />
        </ProviderContainer>
      </main>
      <ProviderStickyActions>
        <Link
          {...authLink('provider', '/signup')}
          className="flex min-h-12 items-center justify-center rounded-pv-action bg-pv-accent px-4 text-pv-body font-bold text-white hover:bg-pv-accent-hover dark:text-pv-bg"
        >
          {ar ? 'إنشاء حساب مهني' : 'Create a professional account'}
        </Link>
      </ProviderStickyActions>
    </div>
  );
}
