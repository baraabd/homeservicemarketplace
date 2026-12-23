import type { AnnualPlan, AnnualPlanCode } from '@homeservicemarketplace/contracts';
import { isAxiosError } from 'axios';

export type Lang = 'ar' | 'en';

export function planName(plan: Pick<AnnualPlan, 'nameAr' | 'nameEn'>, lang: Lang) {
  return lang === 'ar' ? plan.nameAr : plan.nameEn;
}

export function codeLabel(code: AnnualPlanCode, plans: AnnualPlan[], lang: Lang) {
  const plan = plans.find((p) => p.code === code);
  return plan ? planName(plan, lang) : code;
}

export function usd(amount: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function dateLabel(iso: string, lang: Lang) {
  return new Intl.DateTimeFormat(lang, {
    dateStyle: 'medium',
    timeStyle: 'short',
    calendar: 'gregory',
  }).format(new Date(iso));
}

const reasons: Record<string, [string, string]> = {
  PENDING_OTHER_ENVIRONMENT: [
    'توجد دفعة معلّقة. تواصل مع الدعم قبل تغيير الباقة أو تحويل أي مبلغ.',
    'A payment is pending. Contact support before changing plans or sending money.',
  ],
  LEGACY_MEMBERSHIP_ACTIVE: [
    'لديك اشتراك مدفوع ساري المفعول. يمكنك شراء باقة سنوية بعد انتهائه.',
    'Your current paid subscription must expire before you buy an annual plan.',
  ],
  INVALID_EXPIRY: [
    'اختر تاريخ انتهاء بعد بداية الاشتراك وفي غضون عامين منها.',
    'Choose an expiry after the subscription starts and within two years of that date.',
  ],
  INDEPENDENT_SETTLEMENT_REQUIRED: [
    'يلزم تسجيل استلام المبلغ واعتماده من مسؤول آخر.',
    'A second administrator must approve the recorded payment.',
  ],
  OCR_UNAVAILABLE: [
    'تعذّر تحليل الأرقام. يمكنك إدخالها يدويًا.',
    'Number recognition is unavailable. You can enter the details manually.',
  ],
  STALE_TERMS: [
    'تغيّرت الباقة أو بيانات التحويل. حدّث الصفحة وتحقق منها قبل المتابعة.',
    'Plan or transfer details changed. Refresh and verify them before continuing.',
  ],
  PENDING_REVIEW: ['لديك إيصال قيد المراجعة.', 'You already have a receipt under review.'],
  ALREADY_SCHEDULED: ['لديك فترة اشتراك قادمة.', 'You already have a scheduled subscription.'],
  DUPLICATE_PROOF: [
    'سُجّل هذا التحويل سابقًا. راجع سجل الدفعات.',
    'This transfer was already recorded. Check your payment history.',
  ],
  SCANNER_UNAVAILABLE: [
    'فحص الإيصالات غير متاح حاليًا. احتفظ بالإيصال وأعد المحاولة لاحقًا.',
    'Receipt checks are unavailable. Keep your receipt and retry later.',
  ],
  INVALID_RECEIPT: [
    'تعذّر التحقق من صورة الإيصال. اختر صورة أصلية واضحة.',
    'Could not verify the receipt. Select a clear, original image.',
  ],
  PAYMENT_MISMATCH: [
    'بيانات التحويل لا تطابق الطلب. تحقق من حساب المستلم.',
    'Transfer details do not match. Check the recipient account.',
  ],
  INSPECTION_REQUIRED: ['افتح صورة الإيصال وراجعها أولًا.', 'Open and inspect the receipt first.'],
  ALREADY_REVIEWED: [
    'تمت مراجعة الطلب. حدّث قائمة الدفعات.',
    'This payment has already been reviewed. Refresh the list.',
  ],
  SELF_REVIEW_DENIED: [
    'يجب أن يراجع الطلب مسؤول آخر.',
    'Another administrator must review this request.',
  ],
};

export function paymentHoldMessage(lang: Lang) {
  return reasons.PENDING_OTHER_ENVIRONMENT[lang === 'ar' ? 0 : 1];
}

export function errorReason(error: unknown): string | undefined {
  if (!isAxiosError(error)) return;
  const data = error.response?.data;
  const reason = data?.error?.details?.reason ?? data?.details?.reason;
  return typeof reason === 'string' ? reason : undefined;
}

export function describeError(error: unknown, lang: Lang) {
  const ar = lang === 'ar';
  if (isAxiosError(error)) {
    const reason = errorReason(error);
    if (reason && Object.prototype.hasOwnProperty.call(reasons, reason))
      return reasons[reason][ar ? 0 : 1];
    switch (error.response?.status) {
      case 401:
      case 403:
        return ar
          ? 'لا يملك هذا الحساب صلاحية تنفيذ الإجراء.'
          : 'This account is not authorized for that action.';
      case 409:
        return ar
          ? 'تغيّرت البيانات. حدّث الصفحة قبل إعادة المحاولة.'
          : 'Details changed. Refresh before retrying.';
      case 413:
        return ar ? 'حجم الصورة يتجاوز الحد المسموح.' : 'The image is too large.';
      case 400:
      case 422:
        return ar ? 'تحقق من القيم وأعد المحاولة.' : 'Review the entered values and try again.';
    }
  }
  return ar
    ? 'تعذّر تأكيد النتيجة. حدّث الصفحة وتحقق من الحالة قبل المحاولة مجددًا.'
    : 'Could not confirm the result. Refresh and check the status before retrying.';
}

export function directoryLabels(lang: Lang) {
  return lang === 'ar'
    ? {
        none: 'خارج الدليل',
        certified_craftsman: 'الحرفيون المعتمدون',
        certified_craftsman_plus: 'أولوية في دليل الحرفيين',
        certified_workshop: 'الورش والشركات المعتمدة',
      }
    : {
        none: 'Not listed',
        certified_craftsman: 'Certified craftspeople',
        certified_craftsman_plus: 'Priority in craftspeople',
        certified_workshop: 'Certified workshops',
      };
}
