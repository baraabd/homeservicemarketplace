import { isApplePay, acceptsAccountMethod } from '@homeservicemarketplace/contracts';
import { canUseApplePay } from '../../../runtime/wallet';
import type {
  AnnualPaymentMethod,
  AnnualPlan,
  AnnualPlanCode,
} from '@homeservicemarketplace/contracts';
import type { Payments, ProviderCatalog, Proof } from './annual-plans.api';
import { isAxiosError } from 'axios';
import { errorReason, paymentHoldMessage, type Lang } from './display';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';
import { imageSource } from './payment-method-media';
import { newMethod, validDestination } from './payment-settings';

export const rank: Record<AnnualPlanCode, number> = { basic: 0, pro: 1, pro_plus: 2, business: 3 };
export type Account = ProviderCatalog & { payments: Payments };
export type Choice = {
  plan: AnnualPlan;
  method?: AnnualPaymentMethod;
  countryCode?: string;
  correction?: Proof;
  subscriptionId?: string;
  paymentMode: Payments['paymentMode'];
};

function configured(method: AnnualPaymentMethod) {
  return method.enabled && validDestination(method, imageSource(method.qrImageUrl));
}

function countryMethods({ methods, countryCode, shamCash }: ProviderCatalog) {
  // A legacy API exposed only Syrian ShamCash. Never fall back for an empty
  // country catalog, including after its last method has been switched off.
  if (methods === undefined && !countryCode) {
    const legacy: AnnualPaymentMethod = {
      ...newMethod('SY', 'QR', 'شام كاش', 'ShamCash'),
      ...shamCash,
      id: 'shamcash',
    };
    return configured(legacy) ? [legacy] : [];
  }
  return (methods ?? []).filter(
    (method) =>
      acceptsAccountMethod(method, countryCode ?? '') &&
      (!isApplePay(method) || canUseApplePay()) &&
      configured(method),
  );
}

function isShamCash(method: AnnualPaymentMethod) {
  return method.id === 'shamcash' && method.countryCode === 'SY' && method.kind === 'QR';
}

// Only the server can authorize a fallback. Older servers advertised it for
// the platform's ShamCash destination alone, independently of other methods.
export function canReceiveReceipt(payments: Payments, methodId: string | undefined) {
  if (!methodId) return false;
  if (methodId === 'shamcash')
    return (
      !payments.manualReviewBlocked &&
      (payments.scannerReady || payments.manualReviewEnabled === true)
    );
  return payments.scannerReady || payments.manualFallbackAvailable === true;
}

export function checkoutMethods(account: Account, target?: AnnualPlan) {
  const { current, payments, simulation } = account;
  if (account.storeLocked) return [];
  const trialUpgrade = simulation && target && rank[target.code] > rank[current.code];
  return countryMethods(account).filter((method) => {
    if (method.id === 'shamcash' && !isShamCash(method)) return false;
    if (trialUpgrade && !(isShamCash(method) && payments.manualReviewEnabled)) return false;
    return canReceiveReceipt(payments, method.id);
  });
}

export function defaultMethod(methods: AnnualPaymentMethod[]) {
  return methods.length === 1 ? methods[0] : methods.find(isShamCash);
}

export function manualReviewConfirmation(lang: Lang) {
  return lang === 'ar'
    ? 'استلمنا إيصالك للمراجعة اليدوية. تابع القرار في «مدفوعاتي وإيصالاتي». لا تدفع مرة أخرى.'
    : 'We received your receipt for manual review. Track the decision in My payments and receipts. Do not pay again.';
}

/** Holds apply to all changes, including immediate return to free. A payment
 * outage alone must not prevent cancelling a subscription. */
export function planHold({ payments, current, simulation, storeLocked }: Account, lang: Lang) {
  const ar = lang === 'ar';
  if (storeLocked)
    return ar
      ? 'يوجد اشتراك أو عملية شراء قيد التحقق في متجر التطبيقات. راجع اشتراكات المتجر قبل إجراء أي دفعة أخرى.'
      : 'A store subscription or purchase is in progress. Check your store subscriptions before making another payment.';
  if (payments.blockedByOtherEnvironment) return paymentHoldMessage(lang);
  if (payments.legacyMembershipActive)
    return ar
      ? 'لديك اشتراك نشط في النظام السابق. يمكنك اختيار باقة سنوية بعد انتهاء الاشتراك الحالي. لا تحوّل أي مبلغ الآن.'
      : 'You have an active subscription on the previous system. Choose an annual plan after it expires. Do not send funds now.';
  const pending = payments.proofs.find((proof) => proof.status === 'pending_review');
  if (pending?.manualReview) return manualReviewConfirmation(lang);
  if (pending)
    return ar
      ? 'انتظر قرار الإدارة بشأن إيصالك قبل تغيير الباقة. لا تدفع مرة أخرى.'
      : 'Wait for the receipt review before changing plans. Do not pay again.';
  if (payments.next)
    return ar
      ? 'لديك فترة اشتراك قادمة. يمكنك تغيير الباقة بعد بدء تلك الفترة.'
      : 'You can change plans once your scheduled subscription begins.';
  if (simulation) {
    if (
      payments.paymentMode === 'SANDBOX' &&
      !payments.current &&
      (current.code !== 'basic' || payments.manualReviewEnabled) &&
      current.isActive &&
      Date.parse(simulation.endsAt) > Date.now()
    )
      return;
    return ar
      ? 'يدير المسؤول الباقة خلال الاختبار. لا تحوّل أي مبلغ.'
      : 'An administrator manages this test. Do not send funds.';
  }
  if ((payments.current?.planCode ?? 'basic') !== current.code)
    return ar
      ? 'تغيّرت حالة الباقة. حدّث الصفحة للتحقق منها قبل الاختيار.'
      : 'Your subscription status changed. Refresh before choosing a plan.';
}

export function collectionHold(payments: Payments, lang: Lang) {
  const ar = lang === 'ar';
  if (payments.paymentMode !== 'SANDBOX' && payments.paymentMode !== 'LIVE')
    return ar
      ? 'تحصيل رسوم الاشتراكات متوقف حاليًا. لا تحوّل أي مبلغ.'
      : 'Subscription payments are paused. Do not send funds.';
  if (!payments.scannerReady && !payments.manualReviewEnabled && !payments.manualFallbackAvailable)
    return ar
      ? 'تعذّر استقبال الإيصالات حاليًا. لا تحوّل أي مبلغ. إن كنت قد دفعت، احتفظ بالإيصال وأعد إرساله لاحقًا دون تكرار الدفع.'
      : 'Receipt submission is temporarily unavailable. Do not send funds. If you already paid, keep the receipt and submit it later without paying again.';
}

export function missingMethod(countryCode: string | undefined, lang: Lang) {
  const ar = lang === 'ar';
  const country = countryCode ? countryName(countryCode, lang) : ar ? 'بلدك' : 'your country';
  return ar
    ? `لا توجد طريقة دفع مفعّلة في ${country}. لا تحوّل أي مبلغ قبل إتاحة طريقة دفع.`
    : `No payment method is available in ${country}. Do not send funds until a method is enabled.`;
}

export function manualReviewHold(lang: Lang) {
  return lang === 'ar'
    ? 'استقبال إيصالات شام كاش متوقف مؤقتًا. لا ترسل حوالة عبر هذه الوسيلة. إن كنت قد دفعت، احتفظ بالإيصال ولا تدفع مرة أخرى.'
    : 'ShamCash receipt review is temporarily unavailable. Do not transfer funds via ShamCash. If you already paid, keep your receipt and do not pay again.';
}

export function receiptIssue(error: unknown, lang: Lang) {
  const reason = errorReason(error);
  if (reason === 'SHAMCASH_REVIEW_UNAVAILABLE') return manualReviewHold(lang);
  if (reason === 'ANNUAL_PROOF_MISMATCH')
    return lang === 'ar'
      ? 'تعذّر ربط الإيصال بطلب الاشتراك. احتفظ بالإيصال ولا تدفع مرة أخرى. تحقّق من حالة الدفعة، وإذا تكررت المشكلة فتواصل مع الدعم.'
      : 'We could not link the receipt to this subscription. Keep your receipt and do not pay again. Check the payment status and contact support if this continues.';
  if (isAxiosError(error) && (!error.response || error.response.status >= 500))
    return lang === 'ar'
      ? 'لم نتمكن من تأكيد وصول الإيصال. لا تدفع مرة أخرى. تحقّق من حالة الدفعة قبل إعادة إرسال الإيصال.'
      : 'We could not confirm receipt submission. Do not pay again. Check the payment status before resubmitting your receipt.';
}
