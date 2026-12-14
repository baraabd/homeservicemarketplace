import { lazy, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, ArrowDownRight, Moon, RefreshCw, Sun } from 'lucide-react';
import type { AnnualPlan, AnnualPlanCode } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { AsyncBoundary } from '../../AsyncBoundary';
import { LanguageProvider, useLang, LangToggle } from '../../i18n/LanguageContext';
import {
  annualKeys,
  getMyPlans,
  submitProof,
  switchToBasic,
  type Payments,
  type ProviderCatalog,
} from './annual-plans.api';
import {
  codeLabel,
  dateLabel,
  describeError,
  errorReason,
  paymentHoldMessage,
  planName,
  usd,
} from './display';
import { CommissionBadge, PlanCard, TransferDetails, TransferStatus } from './PlanCard';
import { TransferInstructions } from './GatewayFields';
import './annual-plans.css';

const ProviderDirectoryCard = lazy(() =>
  import('../certified-directory/ProviderDirectoryCard').then((module) => ({
    default: module.ProviderDirectoryCard,
  })),
);
const rank: Record<AnnualPlanCode, number> = { basic: 0, pro: 1, pro_plus: 2, business: 3 };
type Account = ProviderCatalog & { payments: Payments };
type Choice = {
  plan: AnnualPlan;
  gatewayVersion: number;
  subscriptionId?: string;
  paymentMode: Payments['paymentMode'];
};

function canTransfer({ payments, shamCash }: Account) {
  return (
    !payments.blockedByOtherEnvironment &&
    (payments.paymentMode === 'SANDBOX' || payments.paymentMode === 'LIVE') &&
    shamCash.enabled &&
    !!shamCash.qrImageUrl &&
    payments.scannerReady
  );
}

function Checkout({
  choice,
  account,
  onCancel,
  onBlocked,
  onSubmitted,
}: {
  choice: Choice;
  account: Account;
  onCancel: () => void;
  onBlocked: () => void;
  onSubmitted: () => Promise<void>;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { plan, gatewayVersion, subscriptionId } = choice;
  const { payments, shamCash, current } = account;
  const basic = plan.code === 'basic';
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File>();
  const [approved, setApproved] = useState(false);
  const [qrLoaded, setQrLoaded] = useState(false);
  const invalidFile =
    file &&
    (file.size === 0 ||
      file.size > 5 * 1024 * 1024 ||
      !['image/png', 'image/jpeg'].includes(file.type));
  const invalidRef = !/^[A-Za-z0-9_./-]{3,100}$/.test(reference.trim());
  const stale =
    !!account.simulation ||
    !!payments.blockedByOtherEnvironment ||
    payments.current?.subscriptionId !== subscriptionId ||
    !!payments.next ||
    payments.proofs.some((p) => p.status === 'pending_review') ||
    !account.plans.some((p) => p.code === plan.code && p.version === plan.version) ||
    (!basic &&
      (!canTransfer(account) ||
        choice.paymentMode !== payments.paymentMode ||
        gatewayVersion !== shamCash.version));
  const submit = useMutation({
    mutationFn: async () => {
      if (basic && subscriptionId) await switchToBasic(subscriptionId);
      else if (!basic && file) await submitProof(plan, gatewayVersion, reference, file);
      else throw new Error('Missing checkout information');
    },
    retry: false,
    onError: (error) => {
      if (errorReason(error) === 'PENDING_OTHER_ENVIRONMENT') onBlocked();
    },
    onSuccess: onSubmitted,
  });
  const ready =
    !stale &&
    approved &&
    !submit.isPending &&
    (basic ? !!subscriptionId : !!file && !invalidFile && !invalidRef);
  const renewOrLower = payments.current && rank[plan.code] <= rank[current.code];
  return (
    <form
      className="ap-stack ap-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit.mutate();
      }}
    >
      <div className="ap-row">
        <h2>
          {planName(plan, lang)} · <bdi dir="ltr">{usd(plan.annualPriceUsd)}</bdi>
        </h2>
        <button
          type="button"
          className="ap-button"
          disabled={submit.isPending}
          onClick={onCancel}
          autoFocus
        >
          {ar ? 'العودة للباقات' : 'Back to plans'}
        </button>
      </div>
      {stale ? (
        <p role="alert" className="ap-notice ap-wait">
          {payments.blockedByOtherEnvironment
            ? paymentHoldMessage(lang)
            : ar
              ? 'تغيّرت بيانات الاشتراك أو التحويل. لا تحوّل أي مبلغ قبل التحقق من الباقة مجددًا.'
              : 'Subscription or payment details changed. Review plans again before transferring funds.'}
        </p>
      ) : (
        <fieldset disabled={submit.isPending} className="ap-stack">
          {basic ? (
            <p className="ap-notice ap-wait">
              {ar
                ? 'تبدأ الباقة المجانية فورًا. ستفقد مزايا المدة المدفوعة المتبقية دون استرداد. يمكنك أيضًا الانتظار حتى انتهاء اشتراكك للعودة تلقائيًا.'
                : 'The free plan starts immediately. You give up the remaining paid benefits without a refund. You can also wait for your plan to expire and return automatically.'}
            </p>
          ) : (
            <>
              <p className="ap-notice">
                {renewOrLower && payments.current
                  ? (ar
                      ? 'تبدأ السنة الجديدة بعد انتهاء الفترة الحالية في '
                      : 'The new year starts when this period ends on ') +
                    dateLabel(payments.current.expiresAt, lang)
                  : payments.current
                    ? ar
                      ? 'تبدأ الترقية لمدة سنة عند الاعتماد وتحل محل المدة الحالية دون استرداد.'
                      : 'The upgrade starts on approval for one year and replaces the current period without a refund.'
                    : ar
                      ? 'تبدأ السنة عند اعتماد الدفعة.'
                      : 'The year starts when payment is approved.'}
              </p>
              {payments.paymentMode === 'SANDBOX' && (
                <p className="ap-notice ap-wait" role="alert">
                  {ar
                    ? 'بيئة اختبار. استخدم إيصالًا تجريبيًا فقط ولا تحوّل أموالًا حقيقية.'
                    : 'Test environment. Use a sample receipt only. Do not send real funds.'}
                </p>
              )}
              <div className="ap-split">
                <TransferInstructions config={shamCash} onValidityChange={setQrLoaded} />
                <div className="ap-stack">
                  <h3>{ar ? 'إرسال إيصال التحويل' : 'Submit transfer receipt'}</h3>
                  <p>
                    {ar ? 'المبلغ المطلوب' : 'Amount due'} ·{' '}
                    <strong>
                      <bdi dir="ltr">{usd(plan.annualPriceUsd)}</bdi>
                    </strong>
                  </p>
                  {shamCash.sypPerUsd !== null && (
                    <p className="ap-hint">
                      {ar ? 'ما يعادل تقريبًا' : 'Approximately'}{' '}
                      {Math.round(plan.annualPriceUsd * shamCash.sypPerUsd).toLocaleString(lang)}{' '}
                      {ar ? 'ليرة سورية' : 'SYP'}
                    </p>
                  )}
                  {payments.paymentMode === 'LIVE' && (
                    <p className="ap-hint">
                      {ar
                        ? 'تحقّق من اسم المستلم والمبلغ في شام كاش قبل التحويل.'
                        : 'Verify the recipient and amount in ShamCash before sending money.'}
                    </p>
                  )}
                  {!qrLoaded && payments.paymentMode === 'LIVE' && (
                    <p className="ap-notice ap-wait" role="status">
                      {ar
                        ? 'لا تحوّل المال قبل ظهور رمز QR.'
                        : 'Wait for the QR image before transferring funds.'}
                    </p>
                  )}
                  <label>
                    {ar ? 'مرجع التحويل' : 'Transfer reference'}
                    <input
                      dir="ltr"
                      autoComplete="off"
                      required
                      maxLength={100}
                      minLength={3}
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </label>
                  {reference && invalidRef && (
                    <p role="alert" className="ap-hint">
                      {ar
                        ? 'أدخل 3 إلى 100 خانة من الأحرف الإنجليزية أو الأرقام أو الرموز . / _ -'
                        : 'Use 3–100 English letters, digits or . / _ -'}
                    </p>
                  )}
                  <label>
                    {ar
                      ? 'صورة الإيصال (PNG أو JPEG حتى 5 ميغابايت)'
                      : 'Receipt image (PNG or JPEG up to 5 MB)'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      required
                      onChange={(e) => setFile(e.target.files?.[0])}
                    />
                  </label>
                  {invalidFile && (
                    <p role="alert" className="ap-notice ap-bad">
                      {ar
                        ? 'اختر صورة صالحة ضمن الحد المسموح.'
                        : 'Choose an image in the accepted format and size.'}
                    </p>
                  )}
                </div>
              </div>
            </>
          )}
          <label className="ap-check">
            <input
              type="checkbox"
              required
              checked={approved}
              onChange={(e) => setApproved(e.target.checked)}
            />
            {basic
              ? ar
                ? 'أوافق على إنهاء الباقة المدفوعة الآن دون استرداد.'
                : 'End my paid plan now without a refund.'
              : payments.paymentMode === 'SANDBOX'
                ? ar
                  ? 'أؤكد استخدام إيصال تجريبي دون دفع أي مبلغ.'
                  : 'I am using a sample receipt without sending money.'
                : ar
                  ? 'أؤكد إتمام التحويل وأوافق على تاريخ بدء الاشتراك الموضح.'
                  : 'I sent the transfer and agree to the start date shown.'}
          </label>
          {submit.isError && (
            <p role="alert" className="ap-notice ap-bad">
              {describeError(submit.error, lang)}
            </p>
          )}
          <button
            type="submit"
            className={basic ? 'ap-button ap-danger' : 'ap-button ap-primary'}
            disabled={!ready}
          >
            {submit.isPending
              ? ar
                ? 'جارٍ الإرسال…'
                : 'Submitting…'
              : basic
                ? ar
                  ? 'العودة الآن إلى المجانية'
                  : 'Switch to free now'
                : ar
                  ? 'إرسال الإيصال للمراجعة'
                  : 'Submit receipt for review'}
          </button>
        </fieldset>
      )}
    </form>
  );
}

function SubscriptionView({ account, userId }: { account: Account; userId: string }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { current, plans, payments, shamCash } = account;
  const client = useQueryClient();
  const [choice, setChoice] = useState<Choice>();
  const [message, setMessage] = useState<'basic' | 'proof'>();
  const pending = payments.proofs.find((p) => p.status === 'pending_review');
  const latest = payments.proofs[0];
  const transfersOpen = canTransfer(account);
  const locked =
    !!account.simulation ||
    !!payments.blockedByOtherEnvironment ||
    !!pending ||
    !!payments.next ||
    (payments.current?.planCode ?? 'basic') !== current.code;
  const onBlocked = () => {
    // Hide the QR and prevent retries until the next authoritative account refresh.
    client.setQueryData<Account>(
      annualKeys.mine(userId),
      (data) =>
        data && { ...data, payments: { ...data.payments, blockedByOtherEnvironment: true } },
    );
    setChoice(undefined);
  };
  const onSubmitted = async () => {
    setMessage(choice?.plan.code === 'basic' ? 'basic' : 'proof');
    await client.invalidateQueries({ queryKey: annualKeys.mine(userId) });
    setChoice(undefined);
  };
  if (choice && !account.simulation)
    return (
      <Checkout
        account={account}
        choice={choice}
        onCancel={() => setChoice(undefined)}
        onBlocked={onBlocked}
        onSubmitted={onSubmitted}
      />
    );
  return (
    <>
      <section className="ap-card ap-stack">
        <div className="ap-row">
          <div>
            <p className="ap-hint">{ar ? 'باقتك الحالية' : 'Your current plan'}</p>
            <h2>
              <bdi>{planName(current, lang)}</bdi>
            </h2>
          </div>
          <CommissionBadge />
        </div>
        {account.simulation ? (
          <p role="status" className="ap-notice ap-wait">
            {ar ? 'اشتراك تجريبي بلا رسوم حتى' : 'No-charge simulation until'}{' '}
            <time dateTime={account.simulation.endsAt}>
              {dateLabel(account.simulation.endsAt, lang)}
            </time>
            .{' '}
            {ar
              ? 'يدير المسؤول الباقة خلال الاختبار. لا تحوّل أي مبلغ.'
              : 'An administrator manages this test. Do not send funds.'}
          </p>
        ) : payments.current ? (
          <p>
            {ar ? 'من' : 'From'} {dateLabel(payments.current.startsAt, lang)} {ar ? 'حتى' : 'to'}{' '}
            {dateLabel(payments.current.expiresAt, lang)}
          </p>
        ) : (
          <p className="ap-hint">
            {ar
              ? 'تستلم كامل أجر الخدمة نقدًا من العميل.'
              : 'You keep the entire service fee in cash from your customer.'}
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
                <bdi dir="ltr">{usd(pending.amountUsd)}</bdi>
              </span>
            </div>
          ) : latest?.status === 'rejected' && message !== 'basic' ? (
            <p className="ap-notice ap-bad">
              {ar
                ? 'رُفض الإيصال. يمكنك إعادة تقديمه بعد التصحيح.'
                : 'Receipt rejected. Correct the details and resubmit.'}{' '}
              <bdi>{latest.adminNote}</bdi>
            </p>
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
      <h2>{ar ? 'مقارنة الباقات السنوية' : 'Compare annual plans'}</h2>
      {!account.simulation && transfersOpen && payments.paymentMode === 'SANDBOX' && (
        <p className="ap-notice ap-wait" role="status">
          {ar
            ? 'هذه بيئة اختبار. لا تحوّل أموالًا حقيقية.'
            : 'Test environment. Do not send real funds.'}
        </p>
      )}
      {payments.blockedByOtherEnvironment ? (
        <p role="alert" className="ap-notice ap-wait">
          {paymentHoldMessage(lang)}
        </p>
      ) : (
        !account.simulation &&
        !transfersOpen && (
          <p role="status" className="ap-notice ap-wait">
            {ar
              ? 'استقبال الإيصالات متوقف حاليًا. يُرجى عدم تحويل أي مبلغ.'
              : 'Receipt submissions are unavailable. Do not send funds.'}
          </p>
        )
      )}
      <div className="ap-plans">
        {plans
          .filter((plan) => plan.isActive)
          .map((plan) => {
            const same = plan.code === current.code;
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
                  <button
                    className="ap-button ap-primary"
                    type="button"
                    disabled={locked || (!transfersOpen && plan.code !== 'basic')}
                    onClick={() => {
                      setMessage(undefined);
                      setChoice({
                        plan,
                        gatewayVersion: shamCash.version,
                        paymentMode: payments.paymentMode,
                        subscriptionId: payments.current?.subscriptionId,
                      });
                    }}
                  >
                    <Icon size={16} aria-hidden />
                    {label} {planName(plan, lang)}
                  </button>
                )}
              </PlanCard>
            );
          })}
      </div>
      {!!payments.proofs.length && (
        <section className="ap-stack">
          <h2>{ar ? 'سجل دفعات شام كاش' : 'ShamCash payment history'}</h2>
          {payments.proofs.map((proof) => (
            <details className="ap-card" key={proof.id}>
              <summary>
                {codeLabel(proof.planCode, plans, lang)} ·{' '}
                <bdi dir="ltr">{usd(proof.amountUsd)}</bdi> <TransferStatus proof={proof} />
              </summary>
              <TransferDetails proof={proof} />
            </details>
          ))}
        </section>
      )}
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
        ) : query.isError ? (
          <p role="alert" className="ap-notice ap-bad">
            {describeError(query.error, lang)}
          </p>
        ) : query.data ? (
          <SubscriptionView
            key={query.data.simulation?.endsAt ?? userId}
            account={query.data}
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
