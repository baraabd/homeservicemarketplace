import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { AnnualPaymentMethod, AnnualPlan } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { submitProof, switchToBasic, type Payments } from './annual-plans.api';
import { dateLabel, describeError, errorReason, planName, usd } from './display';
import { rank, receiptIssue, type Account, type Choice } from './checkout-methods';
import { PaymentInstructions, MethodPicker } from './PaymentInstructions';
import { ReceiptRecovery } from './ReceiptRecovery';
import { ReceiptFields } from './ReceiptFields';
import { methodName } from './payment-settings';
import { TransferInstructions } from './GatewayFields';

function CheckoutDestination({
  method,
  plan,
  sandbox,
}: {
  method: AnnualPaymentMethod;
  plan: AnnualPlan;
  sandbox: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [qrLoaded, setQrLoaded] = useState(false);
  return (
    <section className="ap-stack ap-pay-step">
      <h3 className="ap-step">
        <span aria-hidden>1</span>
        {method.kind === 'QR'
          ? ar
            ? 'رمز الدفع'
            : 'Payment QR code'
          : ar
            ? 'بيانات الدفع'
            : 'Payment details'}
      </h3>
      {method.kind === 'QR' ? (
        <>
          <TransferInstructions
            config={method}
            methodLabel={methodName(method, lang)}
            onValidityChange={setQrLoaded}
          />
          {!sandbox &&
            (qrLoaded ? (
              <p className="ap-hint">
                {ar
                  ? `امسح الرمز من تطبيق ${methodName(method, lang)} على هاتفك. تحقّق من اسم المستلم والمبلغ، ثم احتفظ بصورة التحويل.`
                  : `Scan from the ${methodName(method, lang)} app on your phone. Verify the recipient and amount, then save an image of the transfer.`}
              </p>
            ) : (
              <p className="ap-notice ap-wait" role="status">
                {ar
                  ? 'لا تحوّل المال قبل ظهور رمز QR.'
                  : 'Wait for the QR image before transferring funds.'}
              </p>
            ))}
        </>
      ) : (
        <PaymentInstructions method={method} plan={plan} sandbox={sandbox} />
      )}
    </section>
  );
}

export function PlanCheckoutForm({
  choice,
  account,
  methods,
  blocked,
  onCancel,
  onBlocked,
  onRefresh,
  onSubmitted,
}: {
  choice: Choice;
  account: Account;
  methods: AnnualPaymentMethod[];
  blocked?: string;
  onCancel: () => void;
  onBlocked: () => void;
  onRefresh: () => Promise<Payments | undefined>;
  onSubmitted: (manualReview?: boolean) => Promise<void>;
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
  // The draft stays in this form while the status panel replaces the receipt fields.
  const [attachment, setAttachment] = useState<{ file: File; preview: string }>();
  const file = attachment?.file;
  useEffect(
    () => () => {
      if (attachment) URL.revokeObjectURL(attachment.preview);
    },
    [attachment],
  );
  const [receiptOnly, setReceiptOnly] = useState(Boolean(correction));
  const [approved, setApproved] = useState(false);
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
        return submitProof(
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
  const issue = !basic && submit.isError && receiptIssue(submit.error, lang);
  const missing = [
    invalidRef && (ar ? 'أدخل مرجعًا صحيحًا' : 'Enter a valid reference'),
    (!file || invalidFile) && (ar ? 'أرفق صورة الإيصال' : 'Attach a receipt image'),
    !approved && (ar ? 'حدّد خانة التأكيد' : 'Tick the confirmation box'),
  ].filter(Boolean);
  const showMissing = !basic && missing.length > 0;
  const ready =
    !issue &&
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
          onClick={async () => {
            if (issue) await onRefresh();
            onCancel();
          }}
          autoFocus
        >
          {ar ? 'العودة للباقات' : 'Back to plans'}
        </button>
      </div>
      {issue && file ? (
        <ReceiptRecovery
          message={issue}
          methodId={selected?.id}
          reference={reference}
          fileName={file.name}
          onRefresh={onRefresh}
          onHistory={onCancel}
          onResume={() => {
            setReceiptOnly(true);
            setApproved(false);
            submit.reset();
          }}
        />
      ) : stale || errorReason(submit.error) === 'STALE_TERMS' ? (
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
              {payments.paymentMode === 'SANDBOX' && (
                <p className="ap-notice ap-wait" role="alert">
                  {ar
                    ? 'بيئة اختبار. استخدم إيصالًا تجريبيًا فقط ولا تحوّل أموالًا حقيقية.'
                    : 'Test environment. Use a sample receipt only. Do not send real funds.'}
                </p>
              )}
              {!payments.scannerReady && !receiptOnly && (
                <p className="ap-notice" role="status">
                  <strong>{ar ? 'مراجعة يدوية للإيصال' : 'Manual receipt review'}</strong>{' '}
                  {ar
                    ? 'تحقّق من المستلم والمبلغ، ثم أدخل رقم العملية وأرفق صورة واضحة للإيصال. إذا سبق أن دفعت، أرسل الإيصال فقط.'
                    : 'Check the recipient and amount, then enter the reference and attach a clear receipt image. If you already paid, just submit the receipt.'}
                </p>
              )}
              <p className="ap-notice">
                {renewsAfter
                  ? (ar
                      ? 'تبدأ السنة الجديدة بعد انتهاء الفترة الحالية في '
                      : 'The new year starts when this period ends on ') +
                    dateLabel(renewsAfter, lang)
                  : account.simulation
                    ? ar
                      ? 'عند اعتماد الترقية تنتهي الفترة التجريبية وتبدأ الباقة الجديدة.'
                      : 'Approving the upgrade ends your trial and starts the new plan.'
                    : payments.current
                      ? ar
                        ? 'تبدأ الترقية عند الاعتماد وتحل محل المدة الحالية دون استرداد.'
                        : 'The upgrade starts on approval and replaces the current period without a refund.'
                      : ar
                        ? 'يبدأ الاشتراك عند اعتماد الدفعة.'
                        : 'Your subscription starts when payment is approved.'}
              </p>
              {receiptOnly && method ? (
                <div className="ap-notice ap-wait">
                  <strong>
                    {ar
                      ? 'راجع الإيصال فقط. لا تدفع مرة أخرى.'
                      : 'Review your receipt only. Do not pay again.'}
                  </strong>
                  <p>
                    <bdi>{methodName(method, lang)}</bdi> · <bdi>{method.recipientLabel}</bdi>
                  </p>
                  {correction?.adminNote && (
                    <p>
                      <bdi>{correction.adminNote}</bdi>
                    </p>
                  )}
                </div>
              ) : (
                (methods.length !== 1 || method?.kind !== 'QR') && (
                  <MethodPicker
                    methods={methods}
                    selected={method}
                    onSelect={(next) => {
                      setSelected(next);
                      setReference('');
                      setAttachment(undefined);
                      setApproved(false);
                      submit.reset();
                    }}
                  />
                )
              )}
              {method && (
                <div key={method.id} className={receiptOnly ? 'ap-stack' : 'ap-split'}>
                  {!receiptOnly && (
                    <CheckoutDestination
                      method={method}
                      plan={plan}
                      sandbox={payments.paymentMode === 'SANDBOX'}
                    />
                  )}
                  <section className="ap-stack ap-pay-step">
                    <h3 className="ap-step">
                      {!receiptOnly && <span aria-hidden>2</span>}
                      {ar ? 'إرسال إيصال الدفع' : 'Submit payment receipt'}
                    </h3>
                    <div className="ap-order-amount">
                      <p className="ap-row">
                        {ar ? 'المبلغ المطلوب' : 'Amount due'}{' '}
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
                    </div>
                    <ReceiptFields
                      reference={reference}
                      onReference={setReference}
                      invalidRef={invalidRef}
                      file={file}
                      preview={attachment?.preview}
                      onFile={(next) =>
                        setAttachment({ file: next, preview: URL.createObjectURL(next) })
                      }
                      invalidFile={invalidFile}
                      office={method.kind === 'OFFICE'}
                    />
                  </section>
                </div>
              )}
              {method && (
                <section className="ap-confirmation">
                  <h3 className="ap-step">
                    {!receiptOnly && <span aria-hidden>3</span>}
                    {ar ? 'المراجعة والتفعيل' : 'Review and activation'}
                  </h3>
                  <p>
                    {ar
                      ? 'يطابق فريق المراجعة مرجع التحويل والمبلغ مع حساب الشركة. يمكنك متابعة القرار في سجل دفعات الاشتراك.'
                      : 'The team checks the transfer reference and amount against the company account. Track the decision in your payment history.'}
                  </p>
                </section>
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
              {showMissing && (
                <p id="ap-missing" className="ap-hint" role="status">
                  {missing.join(ar ? '، ثم ' : '. ')}.
                </p>
              )}
              <button
                aria-describedby={showMissing ? 'ap-missing' : undefined}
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
