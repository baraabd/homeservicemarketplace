import { formatSyp, hasAnnualPrice } from '../annual-plans/pricing';
import { nativeRuntime } from '../../../runtime/environment';
import type { PublicAnnualPlan } from '@homeservicemarketplace/contracts';
import { useQuery } from '@tanstack/react-query';
import { BriefcaseBusiness, Calculator, MapPin, Send } from 'lucide-react';
import { FounderOffer } from '../programs/FounderOffer';
import { invitationTarget } from '../programs/programs';
import { Link, useLocation } from 'react-router';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import { planName } from '../annual-plans/display';
import { planBenefits } from '../annual-plans/plan-benefits';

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
    queryFn: async ({ signal }) => {
      const { data } = await api.get<PublicAnnualPlan[]>('/v1/services/annual-plans', {
        signal,
        withCredentials: false,
      });
      if (!Array.isArray(data) || !data.every(hasAnnualPrice))
        throw new Error('Invalid public plans');
      return data;
    },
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
          <article className="border-s-4 border-blue-600 rounded-xl py-3">
            <h3 className="space-y-2 px-4 pb-4 font-bold">
              <span className="block text-lg">
                <bdi className="min-w-0 flex-1 break-words">{planName(plan, lang)}</bdi>
              </span>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <bdi className="text-xl tabular-nums text-pv-accent sm:text-2xl">
                  {formatSyp(plan.annualPriceSyp, lang)}
                </bdi>
                <small className="text-pv-muted">{ar ? 'سنويًا' : 'per year'}</small>
              </span>
            </h3>
            <dl className="divide-y divide-pv-border border-t border-pv-border px-4 text-pv-body">
              {planBenefits(plan, lang).map(({ label, value }) => (
                <div key={label} className="flex items-center justify-between gap-4 py-2">
                  <dt className="text-pv-muted">{label}</dt>
                  <dd className="text-end font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
          </article>
        </ProviderCard>
      ))}
      {plans.isSuccess && (
        <p className="text-pv-label text-pv-muted">
          {ar
            ? 'الأسعار السنوية بالليرة السورية. يعتمد توفّر الباقات على منطقة عملك وحالة حسابك.'
            : 'Annual prices in SYP. Availability depends on your service area and account status.'}
        </p>
      )}
    </ProviderSection>
  );
}

export default function GuestProvider() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const target = invitationTarget(useLocation().search);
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
      <GuestHeader app="provider" returnTo={target} />
      <main className="flex-1">
        <ProviderContainer className="space-y-5 py-5">
          <section className="space-y-4 rounded-3xl bg-gradient-to-br from-blue-950 to-blue-700 p-6 text-white">
            <span className="inline-flex items-center gap-2 font-bold">
              <img
                className="rounded-2xl bg-white"
                src="/bamrak/mark.svg"
                width="56"
                height="56"
                alt=""
              />
              {ar ? 'بأمرك للمهنيين' : 'BAmrak for professionals'}
            </span>
            <h1 className="text-3xl font-extrabold leading-snug">
              {ar
                ? 'اعرض شغلك، واختر الطلبات التي تناسبك'
                : 'Show your work. Choose the jobs that fit.'}
            </h1>
            <p>
              {ar
                ? 'أضف صور أعمالك وحدّد تخصصاتك ومنطقة عملك. بعد مراجعة ملفك واعتماده، قدّم عرضك بالسعر والوقت المناسبين لك.'
                : 'Build your portfolio and choose your specialties and service area. Once approved, send offers on your own terms.'}
            </p>
            {target !== '/provider' && (
              <p className="text-sm font-bold">
                {ar
                  ? 'وصلتك دعوة مهنية. يمكنك تأكيدها بعد تسجيل الدخول.'
                  : 'You have an invitation. Confirm it after signing in.'}
              </p>
            )}
            <Link
              {...authLink('provider', '/signup', target)}
              className="inline-flex rounded-xl bg-amber-400 px-5 py-3 font-bold text-slate-950"
            >
              {ar ? 'ابدأ ملفك المهني' : 'Start your profile'}
            </Link>
          </section>
          {!nativeRuntime && <FounderOffer ar={ar} />}
          <ProviderPageHeader
            title={ar ? 'كيف تحصل على حجز؟' : 'How do bookings work?'}
            subtitle={
              ar
                ? 'يقارن العميل العروض ويختار الأنسب له. وضّح ما يشمله سعرك والمدة المتوقعة لتساعده على الاختيار.'
                : 'Customers compare offers and choose a professional. Explain what your quote covers and how long the work will take.'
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
          <Link
            className="flex items-center gap-3 rounded-xl bg-pv-accent-subtle p-4 font-bold text-pv-accent"
            to="/tools"
          >
            <Calculator size={22} />
            {ar ? 'أدوات مفيدة' : 'Useful tools'}
          </Link>
          {!nativeRuntime && <PublicPlans />}
        </ProviderContainer>
      </main>
      <ProviderStickyActions>
        <Link
          {...authLink('provider', '/signup', target)}
          className="flex min-h-12 items-center justify-center rounded-pv-action bg-pv-accent px-4 text-pv-body font-bold text-white hover:bg-pv-accent-hover dark:text-pv-bg"
        >
          {ar ? 'إنشاء حساب مهني' : 'Create a professional account'}
        </Link>
      </ProviderStickyActions>
    </div>
  );
}
