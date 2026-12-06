import type {
  ProviderProfileCorrectionField,
  ProviderProfileCorrectionStatus,
} from '@homeservicemarketplace/contracts';

export type CorrectionLanguage = 'ar' | 'en';
export const CORRECTION_FIELDS: Record<
  ProviderProfileCorrectionField,
  Record<CorrectionLanguage, string>
> = {
  displayName: { ar: 'الاسم الظاهر', en: 'Display name' },
  headline: { ar: 'العنوان المهني', en: 'Professional headline' },
  bio: { ar: 'نبذة عني', en: 'About me' },
  yearsOfExperience: { ar: 'سنوات الخبرة', en: 'Years of experience' },
  professionSince: { ar: 'تاريخ بداية العمل بالمهنة', en: 'Working in this profession since' },
};
export const CORRECTION_STATUS: Record<
  ProviderProfileCorrectionStatus,
  Record<CorrectionLanguage, string>
> = {
  REQUESTED: { ar: 'مطلوب منك التصحيح', en: 'Correction requested' },
  SUBMITTED: { ar: 'بانتظار مراجعة الإدارة', en: 'Awaiting administrator review' },
  APPROVED: { ar: 'تم اعتماد التصحيح', en: 'Correction approved' },
  REJECTED: { ar: 'لم يُعتمد التصحيح', en: 'Correction rejected' },
  CANCELLED: { ar: 'أُغلق الطلب', en: 'Request cancelled' },
};
export const CORRECTION_COPY = {
  ar: {
    title: 'طلبات تصحيح بياناتي',
    back: 'العودة إلى ملفي',
    refresh: 'تحديث الحالة',
    loading: 'جارٍ تحميل طلبات التصحيح…',
    current: 'بياناتي المعتمدة حاليًا',
    hint: 'راجع ملاحظة الإدارة وأرسل البيانات المطلوبة. تبقى بياناتك المعتمدة وصلاحية عملك كما هي حتى اعتماد التصحيح.',
    empty: 'لا توجد طلبات تصحيح لبياناتك.',
    missing: 'لم يُضف',
    reason: 'ملاحظة الإدارة',
    proposal: 'البيانات المرسلة للمراجعة',
    response: 'ردك على الإدارة (اختياري)',
    submit: 'إرسال التصحيح للمراجعة',
    submitting: 'جارٍ الإرسال…',
    experienceHint:
      'أدخل سنوات الخبرة أو تاريخ بدء المهنة، ويمكنك إدخالهما معًا إذا كانا متوافقين.',
    experienceRequired: 'أدخل سنوات الخبرة أو تاريخ بدء المهنة.',
    pending: 'تم إرسال التصحيح. ستظهر نتيجة مراجعة الإدارة هنا.',
    rejected: 'تبقى بياناتك السابقة معتمدة. إذا احتاجت الإدارة تصحيحًا آخر فسيظهر طلب جديد هنا.',
    decision: 'نتيجة المراجعة',
    history: 'يُعرض أحدث 50 طلبًا، بما فيها أي طلب جارٍ.',
    failed: 'تعذر تحميل طلبات التصحيح. أعد المحاولة.',
    saveFailed: 'تعذر إرسال التصحيح. تحقق من البيانات وأعد المحاولة.',
    conflict: 'تغيّر هذا الطلب. حدّث الحالة قبل إعادة المحاولة.',
    forbidden: 'هذا الإجراء غير متاح لحسابك الحالي.',
    unauthorized: 'انتهت الجلسة. سجل الدخول مجددًا للمتابعة.',
    unavailable: 'طلبات تصحيح البيانات غير متاحة حاليًا. حدّث الحالة أو تواصل مع الدعم.',
    invalid: 'تحقق من الحقول المطلوبة، وتاريخ بدء المهنة، وتوافق سنوات الخبرة مع هذا التاريخ.',
  },
  en: {
    title: 'My profile correction requests',
    back: 'Back to profile',
    refresh: 'Refresh status',
    loading: 'Loading correction requests…',
    current: 'My currently approved details',
    hint: 'Read the administrator’s note and submit the requested details. Your approved profile and work access remain unchanged until the correction is approved.',
    empty: 'You have no profile correction requests.',
    missing: 'Not added',
    reason: 'Administrator’s note',
    proposal: 'Details submitted for review',
    response: 'Your reply to the administrator (optional)',
    submit: 'Submit correction for review',
    submitting: 'Submitting…',
    experienceHint:
      'Enter your years of experience or the date you started. You can enter both if they are consistent.',
    experienceRequired: 'Enter your years of experience or the date you started.',
    pending: 'Your correction was submitted. The administrator’s decision will appear here.',
    rejected:
      'Your previous details remain approved. If another correction is needed, a new request will appear here.',
    decision: 'Review decision',
    history: 'Showing the latest 50 requests, including any active request.',
    failed: 'We could not load your correction requests. Please retry.',
    saveFailed: 'We could not submit your correction. Check the details and retry.',
    conflict: 'This request changed. Refresh its status before trying again.',
    forbidden: 'This action is not available to your current account.',
    unauthorized: 'Your session has ended. Sign in again to continue.',
    unavailable:
      'Profile corrections are temporarily unavailable. Refresh the status or contact support.',
    invalid:
      'Check the requested fields, the profession start date, and that your years of experience are consistent with that date.',
  },
} as const;

export function correctionError(error: unknown, lang: CorrectionLanguage, fallback: string) {
  const status = (error as { response?: { status?: number } })?.response?.status;
  const copy = CORRECTION_COPY[lang];
  if (status === 401) return copy.unauthorized;
  if (status === 403) return copy.forbidden;
  if (status === 404) return copy.unavailable;
  if (status === 409) return copy.conflict;
  if (status === 400 || status === 422) return copy.invalid;
  return fallback;
}
