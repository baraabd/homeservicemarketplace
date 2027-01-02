import { formatSyp } from './pricing';
import { lazy, useState } from 'react';
import { Link } from 'react-router';
import { isAxiosError } from 'axios';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowUpRight,
  ArrowDownRight,
  Moon,
  RefreshCw,
  Sun,
  ReceiptText,
} from 'lucide-react';
import type { AnnualPlan } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { AsyncBoundary } from '../../AsyncBoundary';
import { LanguageProvider, useLang, LangToggle } from '../../i18n/LanguageContext';
import { annualKeys, getMyPlans, type Payments, type Proof } from './annual-plans.api';
import { codeLabel, dateLabel, describeError, planName } from './display';
import { CommissionBadge, PlanCard, TransferStatus } from './PlanCard';
import {
  checkoutMethods,
  collectionHold,
  defaultMethod,
  manualReviewConfirmation,
  missingMethod,
  manualReviewHold,
  planHold,
  rank,
  type Account,
  type Choice,
} from './checkout-methods';
import { SubscriptionHistory, SubscriptionPeriod } from './SubscriptionActivity';
import { PlanCheckoutForm } from './PlanCheckoutForm';
import { methodName } from './payment-settings';
import { acceptsServiceCountry } from '../../../runtime/commercial-market';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';
import './annual-plans.css';

const ProviderDirectoryCard = lazy(() =>
  import('../certified-directory/ProviderDirectoryCard').then((module) => ({
    default: module.ProviderDirectoryCard,
  })),
);
function SubscriptionView({
  account,
  userId,
  refreshFailed,
  refresh,
}: {
  account: Account;
  userId: string;
  refreshFailed: boolean;
  refresh: () => Promise<Payments | undefined>;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { current, plans, payments, countryCode } = account;
  const client = useQueryClient();
  const [choice, setChoice] = useState<Choice>();
  const [message, setMessage] = useState<'basic' | 'proof' | 'manual'>();
  const pending = payments.proofs.find((p) => p.status === 'pending_review');
  const latest = payments.proofs[0];
  const methods = checkoutMethods(account, choice?.plan);
  const hold = refreshFailed
    ? ar
      ? 'تعذّر تحديث حالة الاشتراك. حدّث الصفحة قبل المتابعة.'
      : 'Unable to refresh your subscription. Refresh before continuing.'
    : planHold(account, lang);
  const marketHold = acceptsServiceCountry(countryCode)
    ? undefined
    : ar
      ? 'الاشتراكات المدفوعة متاحة في سوريا فقط. تحقّق من بلد منطقة عملك قبل الدفع.'
      : 'Paid subscriptions are available only in Syria. Check your work area before paying.';
  const paymentHold = hold ?? marketHold ?? collectionHold(payments, lang);
  const shamCashHold = payments.manualReviewBlocked ? manualReviewHold(lang) : undefined;
  const blocked =
    paymentHold ??
    (!methods.length ? (shamCashHold ?? missingMethod(countryCode, lang)) : undefined);
  const blockFor = (plan: AnnualPlan) => {
    const trialUpgrade = payments.manualReviewEnabled && rank[plan.code] > rank[current.code];
    if (account.simulation && plan.code !== current.code && !trialUpgrade) return 'ap-simulation';
    // Manual checkout remains discoverable while the administrator sets up
    // ShamCash. Never show a destination or accept a receipt until it is ready.
    if (!blocked && shamCashHold && account.simulation && trialUpgrade) return 'ap-shamcash-block';
    const unavailable = payments.manualReviewEnabled && !shamCashHold ? paymentHold : blocked;
    if (plan.code === 'basic' ? hold : unavailable) return 'ap-payment-block';
  };
  const retryPlan =
    latest?.status === 'rejected' &&
    acceptsServiceCountry(latest.countryCode) &&
    plans.find(
      (plan) =>
        plan.isActive &&
        plan.code === latest.planCode &&
        plan.version === latest.planVersion &&
        plan.annualPriceSyp === latest.amountSyp,
    );
  const retryMethod =
    latest?.status === 'rejected' &&
    retryPlan &&
    checkoutMethods(account, retryPlan).find(
      (method) => method.id === latest.methodId && method.version === latest.gatewayVersion,
    );
  function beginCheckout(plan: AnnualPlan, correction?: Proof) {
    setMessage(undefined);
    setChoice({
      plan,
      countryCode,
      correction,
      method:
        correction && retryMethod ? retryMethod : defaultMethod(checkoutMethods(account, plan)),
      paymentMode: payments.paymentMode,
      subscriptionId: payments.current?.subscriptionId,
    });
  }
  const onBlocked = () => {
    // Hide the QR and prevent retries until the next authoritative account refresh.
    client.setQueryData<Account>(
      annualKeys.mine(userId),
      (data) =>
        data && { ...data, payments: { ...data.payments, blockedByOtherEnvironment: true } },
    );
    setChoice(undefined);
  };
  const onSubmitted = async (manualReview?: boolean) => {
    setMessage(choice?.plan.code === 'basic' ? 'basic' : manualReview ? 'manual' : 'proof');
    await client.invalidateQueries({ queryKey: annualKeys.mine(userId) });
    setChoice(undefined);
  };
  if (choice && blockFor(choice.plan) !== 'ap-simulation')
    return (
      <PlanCheckoutForm
        account={account}
        choice={choice}
        methods={methods}
        blocked={choice.plan.code === 'basic' ? hold : blocked}
        onCancel={() => setChoice(undefined)}
        onRefresh={refresh}
        onBlocked={onBlocked}
        onSubmitted={onSubmitted}
      />
    );
  if (refreshFailed)
    return (
      <>
        {message === 'manual' && (
          <p role="status" className="ap-notice ap-good">
            {manualReviewConfirmation(lang)}
          </p>
        )}
        <p role="alert" className="ap-notice ap-bad">
          {hold}
        </p>
      </>
    );
  return (
    <>
      <section className="ap-card ap-stack ap-current-summary">
        <div className="ap-row">
          <div>
            <p className="ap-hint">{ar ? 'باقتك الحالية' : 'Your current plan'}</p>
            <h2>
              <bdi>{planName(current, lang)}</bdi>
            </h2>
          </div>
          {!countryCode || countryCode === 'SY' ? (
            <CommissionBadge />
          ) : (
            <span className="ap-chip">{countryName(countryCode, lang)}</span>
          )}
        </div>
        {account.simulation ? (
          <>
            <SubscriptionPeriod expiresAt={account.simulation.endsAt} />
            <p role="status" id="ap-simulation" tabIndex={-1} className="ap-notice ap-wait">
              {ar ? 'اشتراك تجريبي بلا رسوم' : 'No-charge simulation'} ·{' '}
              {payments.manualReviewEnabled
                ? ar
                  ? 'استخدم إيصالًا تجريبيًا للترقية أو التجديد. لتخفيض الباقة راجع المسؤول.'
                  : 'Use a sample receipt to upgrade or renew. Contact an administrator to downgrade.'
                : ar
                  ? 'يتولّى المسؤول تغيير الباقة أثناء التجربة.'
                  : 'Only an administrator can switch plans during a simulation.'}
            </p>
          </>
        ) : payments.current ? (
          <SubscriptionPeriod
            startsAt={payments.current.startsAt}
            expiresAt={payments.current.expiresAt}
          />
        ) : (
          (!countryCode || countryCode === 'SY') && (
            <p className="ap-hint">
              {ar
                ? 'تستلم كامل أجر الخدمة نقدًا من العميل.'
                : 'You keep the entire service fee in cash from your customer.'}
            </p>
          )
        )}
        {!current.isActive && (
          <p className="ap-notice ap-wait">
            {ar
              ? 'تستمر مزاياك حتى نهاية الفترة الحالية. التجديد مغلق لهذه الباقة.'
              : 'Your benefits continue until the end of this period. Renewal is closed for this plan.'}
          </p>
        )}
        {payments.next && (
          <p className="ap-notice ap-good">
            {ar ? 'الفترة القادمة' : 'Next period'} ·{' '}
            {codeLabel(payments.next.planCode, plans, lang)} ·{' '}
            {dateLabel(payments.next.startsAt, lang)} — {dateLabel(payments.next.expiresAt, lang)}
          </p>
        )}
        <div aria-live="polite">
          {pending ? (
            <div className="ap-row">
              <TransferStatus proof={pending} />
              <span>
                {codeLabel(pending.planCode, plans, lang)} ·{' '}
                <bdi>{formatSyp(pending.amountSyp, lang)}</bdi>
              </span>
            </div>
          ) : latest?.status === 'rejected' && message !== 'basic' ? (
            <div className="ap-stack">
              <p className="ap-notice ap-bad">
                {retryPlan && acceptsServiceCountry(countryCode)
                  ? ar
                    ? 'رُفض الإيصال. يمكنك إعادة تقديمه بعد التصحيح.'
                    : 'Receipt rejected. Correct the details and resubmit.'
                  : ar
                    ? 'رُفض الإيصال.'
                    : 'Receipt rejected.'}{' '}
                <bdi>{latest.adminNote}</bdi>
              </p>
              {retryPlan && !blockFor(retryPlan) && retryMethod && (
                <button
                  className="ap-button"
                  type="button"
                  onClick={() => beginCheckout(retryPlan, latest)}
                >
                  {ar ? 'إعادة إرسال الإيصال' : 'Resubmit receipt'}
                </button>
              )}
            </div>
          ) : (
            message && (
              <p className="ap-notice ap-good">
                {message === 'basic'
                  ? ar
                    ? 'تم تفعيل الباقة المجانية.'
                    : 'The free plan is active.'
                  : latest?.status === 'approved'
                    ? ar
                      ? 'اعتُمدت الدفعة.'
                      : 'Payment approved.'
                    : ar
                      ? 'تم إرسال الإيصال. راجع آخر حالة في سجل الدفعات.'
                      : 'Receipt submitted. Check payment history for the latest status.'}
              </p>
            )
          )}
        </div>
        {current.qrCardEnabled && (
          <AsyncBoundary>
            <ProviderDirectoryCard />
          </AsyncBoundary>
        )}
      </section>
      <div className="ap-row">
        <h2>{ar ? 'مقارنة الباقات السنوية' : 'Compare annual plans'}</h2>
        <a className="ap-button" href="#ap-payment-history">
          <ReceiptText size={17} aria-hidden />
          {ar ? 'مدفوعاتي وإيصالاتي' : 'My payments and receipts'}
        </a>
      </div>
      {!blocked && shamCashHold && (
        <p id="ap-shamcash-block" className="ap-notice ap-wait" role="status" tabIndex={-1}>
          {shamCashHold}
        </p>
      )}
      {blocked ? (
        <p
          id="ap-payment-block"
          tabIndex={-1}
          role={payments.blockedByOtherEnvironment ? 'alert' : 'status'}
          className="ap-notice ap-wait"
        >
          {blocked}
        </p>
      ) : (
        <>
          {payments.paymentMode === 'SANDBOX' && (
            <p className="ap-notice ap-wait" role="status">
              {ar
                ? 'هذه بيئة اختبار. لا تحوّل أموالًا حقيقية.'
                : 'Test environment. Do not send real funds.'}
            </p>
          )}
          {countryCode === 'SY' && (
            <p className="ap-notice">
              {ar
                ? 'للاشتراك أو التجديد، اختر الباقة ثم وسيلة الدفع المحلية. راجع المبلغ وبيانات المستلم، وأرسل الإيصال مرة واحدة. أجور الزيارات والإصلاحات منفصلة.'
                : 'To subscribe or renew, choose a plan and a local method. Verify the amount and recipient, then submit your receipt once. Visits and repairs are paid separately.'}
            </p>
          )}
          <p className="ap-hint">
            {ar ? 'طرق الدفع المتاحة في' : 'Payment options in'}{' '}
            {countryName(methods[0].countryCode, lang)} ·{' '}
            {methods.map((method) => methodName(method, lang)).join(ar ? '، ' : ', ')}
          </p>
        </>
      )}
      <div className="ap-plans">
        {plans
          .filter((plan) => plan.isActive)
          .map((plan) => {
            const same = plan.code === current.code;
            const reasonId = blockFor(plan);
            const upgrade = rank[plan.code] > rank[current.code];
            const Icon = same ? RefreshCw : upgrade ? ArrowUpRight : ArrowDownRight;
            const label = same
              ? ar
                ? 'تجديد'
                : 'Renew'
              : upgrade
                ? ar
                  ? 'ترقية إلى'
                  : 'Upgrade to'
                : ar
                  ? 'انتقال إلى'
                  : 'Switch to';
            return (
              <PlanCard plan={plan} current={same} key={plan.code}>
                {!(same && plan.code === 'basic') && (
                  <>
                    <button
                      className="ap-button ap-primary"
                      type="button"
                      disabled={!!reasonId}
                      aria-describedby={reasonId}
                      onClick={() => beginCheckout(plan)}
                    >
                      <Icon size={16} aria-hidden />
                      {label} {planName(plan, lang)}
                    </button>
                    {reasonId && (
                      <a className="ap-why" href={'#' + reasonId}>
                        {ar ? 'لماذا لا يمكنني تغيير الباقة؟' : 'Why can’t I change plans?'}
                      </a>
                    )}
                  </>
                )}
              </PlanCard>
            );
          })}
      </div>
      <SubscriptionHistory userId={userId} plans={plans} proofs={payments.proofs} />
    </>
  );
}

function AnnualSubscription() {
  const { lang, dir, darkMode, toggleDarkMode } = useLang();
  const { user } = useAuth();
  const ar = lang === 'ar';
  const provider = user?.roles?.includes('provider');
  const userId = user?.id ?? '';
  const query = useQuery({
    queryKey: annualKeys.mine(userId),
    queryFn: ({ signal }) => getMyPlans(signal),
    enabled: !!provider,
    gcTime: 0,
    retry: false,
    refetchInterval: (state) =>
      state.state.error
        ? false
        : state.state.data?.payments.proofs.some((p) => p.status === 'pending_review')
          ? 10000
          : 60000,
  });
  const status = isAxiosError(query.error) ? query.error.response?.status : undefined;
  const accessLost = status === 401 || status === 403;
  return (
    <div dir={dir} lang={lang} className={`ap-page${darkMode ? ' dark' : ''}`}>
      <main className="ap-surface ap-stack">
        <nav className="ap-row">
          <Link className="ap-button" to="/provider/profile">
            <ArrowLeft className="rtl:rotate-180" size={16} aria-hidden />
            {ar ? 'الملف الشخصي' : 'Profile'}
          </Link>
          <div className="ap-row">
            <LangToggle />
            <button
              type="button"
              className="ap-button"
              aria-label={ar ? 'الوضع الداكن' : 'Dark mode'}
              aria-pressed={darkMode}
              onClick={toggleDarkMode}
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </nav>
        <header className="ap-row">
          <h1>{ar ? 'اشتراكي السنوي' : 'My annual subscription'}</h1>
          {provider && (
            <button
              type="button"
              className="ap-button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
            >
              <RefreshCw aria-hidden size={16} />
              {ar ? 'تحديث' : 'Refresh'}
            </button>
          )}
        </header>
        {!provider ? (
          <p role="alert">
            {ar ? 'هذه الصفحة مخصصة للمهنيين.' : 'A provider account is required.'}
          </p>
        ) : query.isError && (!query.data || accessLost) ? (
          <p role="alert" className="ap-notice ap-bad">
            {describeError(query.error, lang)}
          </p>
        ) : query.data ? (
          <SubscriptionView
            key={`${userId}-${query.data.simulation?.endsAt ?? ''}`}
            account={query.data}
            refreshFailed={query.isError}
            refresh={async () => {
              const result = await query.refetch({ throwOnError: false });
              return result.isSuccess ? result.data.payments : undefined;
            }}
            userId={userId}
          />
        ) : (
          <p role="status">{ar ? 'جارٍ تحميل الاشتراك…' : 'Loading subscription…'}</p>
        )}
      </main>
    </div>
  );
}

// Standalone routes mount outside Root's phone shell and language context.
export function PlanCheckoutShamCashScreen() {
  return (
    <LanguageProvider>
      <AnnualSubscription />
    </LanguageProvider>
  );
}
