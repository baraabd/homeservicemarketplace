import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { AnnualPaymentMethod } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { submitProof, switchToBasic } from './annual-plans.api';
import { dateLabel, describeError, errorReason, planName, usd } from './display';
import { rank, type Account, type Choice } from './checkout-methods';
import { PaymentInstructions, MethodPicker } from './PaymentInstructions';
import { ReceiptFields } from './ReceiptFields';
import { methodName } from './payment-settings';
import { TransferInstructions } from './GatewayFields';

export function PlanCheckoutForm({
  choice,
  account,
  methods,
  blocked,
  onCancel,
  onBlocked,
  onSubmitted,
}: {
  choice: Choice;
  account: Account;
  methods: AnnualPaymentMethod[];
  blocked?: string;
  onCancel: () => void;
  onBlocked: () => void;
  onSubmitted: () => Promise<void>;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { plan, subscriptionId, correction } = choice;
  const { payments, current } = account;
  const basic = plan.code === 'basic';
  const [selected, setSelected] = useState(choice.method);
  const method =
    selected && methods.find((m) => m.id === selected.id && m.version === selected.version);
  const [reference, setReference] = useState(correction?.transactionRef ?? '');
  const [file, setFile] = useState<File>();
  const [approved, setApproved] = useState(false);
  const [qrLoaded, setQrLoaded] = useState(false);
  const invalidFile =
    !!file &&
    (file.size === 0 ||
      file.size > 5 * 1024 * 1024 ||
      !['image/png', 'image/jpeg'].includes(file.type));
  const invalidRef = !/^[A-Za-z0-9_./-]{3,100}$/.test(reference.trim());
  const stale =
    !!blocked ||
    payments.current?.subscriptionId !== subscriptionId ||
    !account.plans.some((p) => p.isActive && p.code === plan.code && p.version === plan.version) ||
    (!basic &&
      (choice.paymentMode !== payments.paymentMode ||
        choice.countryCode !== account.countryCode ||
        (!!selected && !method)));
  const submit = useMutation({
    mutationFn: async () => {
      if (basic && subscriptionId) await switchToBasic(subscriptionId);
      else if (!basic && file && method)
        await submitProof(
          plan,
          method.version,
          reference,
          file,
          account.methods ? method.id : undefined,
          account.simulation?.endsAt,
        );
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
    (basic ? !!subscriptionId : !!method && !!file && !invalidFile && !invalidRef);
  const renewsAfter =
    rank[plan.code] <= rank[current.code]
      ? (payments.current?.expiresAt ?? account.simulation?.endsAt)
      : undefined;
  return (
    <form
      className="ap-stack ap-card ap-checkout"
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
      {stale || errorReason(submit.error) === 'STALE_TERMS' ? (
        <p role="alert" className="ap-notice ap-wait">
          {blocked ??
            (ar
              ? 'تغيّرت بيانات الاشتراك أو الدفع. لا تدفع قبل التحقق من الباقة مجددًا. إن كنت قد دفعت، احتفظ بالإيصال وتواصل مع الدعم.'
              : 'Subscription or payment details changed. Review plans again before paying. If you already paid, keep your receipt and contact support.')}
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
                {renewsAfter
                  ? (ar
                      ? 'تبدأ السنة الجديدة بعد انتهاء الفترة الحالية في '
                      : 'The new year starts when this period ends on ') +
                    dateLabel(renewsAfter, lang)
                  : payments.current
                    ? ar
                      ? 'تبدأ الترقية عند الاعتماد وتحل محل المدة الحالية دون استرداد.'
                      : 'The upgrade starts on approval and replaces the current period without a refund.'
                    : ar
                      ? 'يبدأ الاشتراك عند اعتماد الدفعة.'
                      : 'Your subscription starts when payment is approved.'}
              </p>
              <p className="ap-hint">
                {ar
                  ? 'تحدّد الإدارة تاريخ الانتهاء عند الاعتماد. سيظهر في سجلّ الدفعات.'
                  : 'The team sets the end date on approval. You can see it in your payment history.'}
              </p>
              {payments.paymentMode === 'SANDBOX' && (
                <p className="ap-notice ap-wait" role="alert">
                  {ar
                    ? 'بيئة اختبار. استخدم إيصالًا تجريبيًا فقط ولا تحوّل أموالًا حقيقية.'
                    : 'Test environment. Use a sample receipt only. Do not send real funds.'}
                </p>
              )}
              {correction && method ? (
                <div className="ap-notice ap-wait">
                  <strong>
                    {ar
                      ? 'تصحيح الإيصال فقط. لا تدفع مرة أخرى.'
                      : 'Replace your receipt only. Do not pay again.'}
                  </strong>
                  <p>
                    <bdi>{methodName(method, lang)}</bdi> · <bdi>{method.recipientLabel}</bdi>
                  </p>
                  <p>
                    <bdi>{correction.adminNote}</bdi>
                  </p>
                </div>
              ) : (
                <MethodPicker
                  methods={methods}
                  selected={method}
                  onSelect={(next) => {
                    setSelected(next);
                    setReference('');
                    setFile(undefined);
                    setApproved(false);
                    setQrLoaded(false);
                    submit.reset();
                  }}
                />
              )}
              {method && (
                <div key={method.id} className={correction ? 'ap-stack' : 'ap-split'}>
                  {!correction &&
                    (method.kind === 'QR' ? (
                      <TransferInstructions
                        config={method}
                        methodLabel={methodName(method, lang)}
                        onValidityChange={setQrLoaded}
                      />
                    ) : (
                      <PaymentInstructions
                        method={method}
                        plan={plan}
                        sandbox={payments.paymentMode === 'SANDBOX'}
                      />
                    ))}
                  <div className="ap-stack">
                    <h3>{ar ? 'إرسال إيصال الدفع' : 'Submit payment receipt'}</h3>
                    <p>
                      {ar ? 'المبلغ المطلوب' : 'Amount due'} ·{' '}
                      <strong>
                        <bdi dir="ltr">{usd(plan.annualPriceUsd)}</bdi>
                      </strong>
                    </p>
                    {method.sypPerUsd !== null && (
                      <p className="ap-hint">
                        {ar ? 'ما يعادل تقريبًا' : 'Approximately'}{' '}
                        {Math.round(plan.annualPriceUsd * method.sypPerUsd).toLocaleString(lang)}{' '}
                        {ar ? 'ليرة سورية' : 'SYP'}
                      </p>
                    )}
                    {!correction && payments.paymentMode === 'LIVE' && (
                      <p className="ap-hint">
                        {ar
                          ? 'تحقّق من اسم المستلم والمبلغ قبل الدفع. ستراجع الإدارة الإيصال قبل تفعيل الباقة.'
                          : 'Check the recipient and amount before paying. The team will verify the receipt before activation.'}
                      </p>
                    )}
                    {!correction &&
                      !qrLoaded &&
                      method.kind === 'QR' &&
                      payments.paymentMode === 'LIVE' && (
                        <p className="ap-notice ap-wait" role="status">
                          {ar
                            ? 'لا تحوّل المال قبل ظهور رمز QR.'
                            : 'Wait for the QR image before transferring funds.'}
                        </p>
                      )}
                    <ReceiptFields
                      reference={reference}
                      onReference={setReference}
                      invalidRef={invalidRef}
                      file={file}
                      onFile={setFile}
                      invalidFile={invalidFile}
                      office={method.kind === 'OFFICE'}
                    />
                  </div>
                </div>
              )}
            </>
          )}
          {(basic || method) && (
            <>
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
                      ? 'أؤكد إتمام الدفع وأوافق على تاريخ بدء الاشتراك الموضح.'
                      : 'I completed payment and agree to the start date shown.'}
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
            </>
          )}
        </fieldset>
      )}
    </form>
  );
}
