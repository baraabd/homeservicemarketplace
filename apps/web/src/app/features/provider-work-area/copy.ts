import type {
  ProviderWorkArea,
  ProviderWorkAreaChangeStatus,
} from '@homeservicemarketplace/contracts';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';

export type WorkAreaLanguage = 'ar' | 'en';

const en = {
  title: 'Work area settings',
  current: 'Approved work area',
  savedArea: 'Saved work area',
  areaNeedsReview: 'Saved work area needs review',
  areaReviewHint:
    'Your saved work country or city could not be verified together. Choose a country and city below and request administrator review.',
  areaVerificationUnavailable:
    'We could not verify your saved work area. Refresh its status, or contact support if the problem continues. Changes still need administrator approval.',
  requested: 'Requested work area',
  currentHint: 'Your approved city is used when you sign in and view available requests.',
  approvalHint: 'Your current work area stays active until an administrator approves this request.',
  back: 'Back to profile',
  refresh: 'Refresh status',
  loading: 'Loading your work area…',
  failed: 'We could not load your work area. Please retry.',
  unavailable:
    'Work area review is temporarily unavailable. Changes still need administrator approval. Refresh this status and try again, or contact support if the problem continues.',
  saveFailed: 'The request could not be saved. Check your choices and retry.',
  conflict: 'This request or work area changed. Refresh its status before trying again.',
  forbidden: 'You do not have permission to make this change.',
  unauthorized: 'Your session has ended. Sign in again to continue.',
  country: 'Country of work',
  chooseCountry: 'Choose a country',
  city: 'City of work',
  cityHint:
    'Choose a city in the selected country. Device location does not change your approved area.',
  timezone: 'Working hours timezone',
  chooseTimezone: 'Choose a timezone',
  timezoneHint:
    'Your working hours keep their local clock times in the approved timezone. Existing bookings keep their scheduled times.',
  reason: 'Reason for changing the work area',
  reasonHint: 'Explain your request in 3–500 characters.',
  send: 'Request administrator approval',
  sending: 'Submitting request…',
  cancel: 'Cancel this request',
  cancelling: 'Cancelling…',
  decisionReason: 'Administrator decision',
  requestReason: 'Provider’s reason',
  noArea: 'Not set',
  onboarding:
    'Work area changes are available after provider approval while the account remains eligible. Review your account status to continue.',
  onboardingLink: 'Review provider status',
  marketsFailed: 'Available countries could not be loaded. Retry before submitting.',
  mapTitle: 'Optional starting point',
  mapHint:
    'Select a point in the requested city, or submit the city without a pin. Your old pin is cleared when you choose a different city.',
  clearPoint: 'Remove requested point',
  pointOutside: 'Choose a point inside the selected country.',
  radius: 'Work radius',
  distanceUnit: 'km',
  queueTitle: 'Work area change requests',
  queueHint: 'Review the current and requested work areas before applying a change.',
  providerQueueHint:
    'These are this provider’s current change requests, separate from the joining application snapshot above. Approving a request updates the saved country, city and timezone together.',
  allRequests: 'All work area requests',
  noDecision:
    'No decision is available for this request to your account. Another authorised reviewer may be required.',
  queueEmpty: 'No requests with this status.',
  queueFailed: 'Work area requests could not be loaded.',
  status: 'Request status',
  approve: 'Approve work area',
  reject: 'Reject request',
  deciding: 'Saving decision…',
  decisionLabel: 'Decision reason (visible to the provider)',
  decisionRequired:
    'Enter a decision reason of at least 3 characters before approving or rejecting.',
  decisionFailed: 'The decision could not be saved. Refresh the request and retry.',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  backToProviders: 'Back to providers',
  openProvider: 'Open provider profile',
};

const ar: typeof en = {
  title: 'إعدادات منطقة العمل',
  current: 'منطقة العمل المعتمدة',
  savedArea: 'منطقة العمل المحفوظة',
  areaNeedsReview: 'منطقة العمل المحفوظة تحتاج مراجعة',
  areaReviewHint:
    'تعذر التحقق من توافق دولة العمل والمدينة المحفوظتين. اختر الدولة والمدينة أدناه واطلب مراجعتهما من الأدمن.',
  areaVerificationUnavailable:
    'تعذر التحقق من منطقة العمل المحفوظة. حدّث حالتها أو تواصل مع الدعم إذا استمرت المشكلة. ما زالت التغييرات تتطلب موافقة الأدمن.',
  requested: 'منطقة العمل المطلوبة',
  currentHint: 'تظهر مدينتك المعتمدة عند تسجيل الدخول وعرض الطلبات المتاحة.',
  approvalHint: 'تبقى منطقة عملك الحالية فعالة حتى يوافق الأدمن على هذا الطلب.',
  back: 'العودة إلى الملف',
  refresh: 'تحديث حالة الطلب',
  loading: 'جارٍ تحميل منطقة العمل…',
  failed: 'تعذر تحميل منطقة العمل. حاول مرة أخرى.',
  unavailable:
    'خدمة مراجعة منطقة العمل غير متاحة حالياً. ما زالت التغييرات تتطلب موافقة الأدمن. حدّث حالة الطلب وحاول مجدداً، أو تواصل مع الدعم إذا استمرت المشكلة.',
  saveFailed: 'تعذر حفظ الطلب. تحقق من الخيارات وحاول مرة أخرى.',
  conflict: 'تغير الطلب أو منطقة العمل. حدّث الحالة قبل المحاولة مجددًا.',
  forbidden: 'ليست لديك صلاحية تنفيذ هذا التغيير.',
  unauthorized: 'انتهت جلستك. سجّل الدخول مجددًا للمتابعة.',
  country: 'دولة العمل',
  chooseCountry: 'اختر الدولة',
  city: 'مدينة العمل',
  cityHint: 'اختر مدينة ضمن الدولة المحددة. موقع جهازك لا يغير منطقتك المعتمدة.',
  timezone: 'المنطقة الزمنية لساعات العمل',
  chooseTimezone: 'اختر المنطقة الزمنية',
  timezoneHint:
    'تبقى ساعات عملك بالتوقيت المحلي نفسه في المنطقة الزمنية المعتمدة. الحجوزات القائمة تحتفظ بمواعيدها.',
  reason: 'سبب طلب تغيير منطقة العمل',
  reasonHint: 'وضّح سبب طلبك في 3 إلى 500 حرف.',
  send: 'طلب موافقة الأدمن',
  sending: 'جارٍ إرسال الطلب…',
  cancel: 'إلغاء طلب التغيير',
  cancelling: 'جارٍ الإلغاء…',
  decisionReason: 'قرار الأدمن',
  requestReason: 'سبب طلب المهني',
  noArea: 'غير محددة',
  onboarding:
    'تتاح طلبات تغيير منطقة العمل بعد اعتماد حسابك وبقاء أهليته للعمل. راجع حالة حسابك للمتابعة.',
  onboardingLink: 'مراجعة حالة المهني',
  marketsFailed: 'تعذر تحميل الدول المتاحة. أعد المحاولة قبل إرسال الطلب.',
  mapTitle: 'نقطة انطلاق اختيارية',
  mapHint:
    'اختر نقطة داخل المدينة المطلوبة، أو أرسل المدينة دون نقطة. تُزال النقطة القديمة عند اختيار مدينة أخرى.',
  clearPoint: 'إزالة النقطة المطلوبة',
  pointOutside: 'اختر نقطة داخل الدولة المحددة.',
  radius: 'نطاق العمل',
  distanceUnit: 'كم',
  queueTitle: 'طلبات تغيير منطقة العمل',
  queueHint: 'راجع منطقة العمل الحالية والمطلوبة قبل اعتماد التغيير.',
  providerQueueHint:
    'هذه طلبات التغيير الحالية لهذا المهني، وهي مستقلة عن نسخة طلب الانضمام أعلاه. اعتماد الطلب يحدّث الدولة والمدينة والمنطقة الزمنية المحفوظة معًا.',
  allRequests: 'جميع طلبات منطقة العمل',
  noDecision: 'لا يتاح لحسابك تسجيل قرار لهذا الطلب. قد يلزم مراجع مخوّل آخر.',
  queueEmpty: 'لا توجد طلبات بهذه الحالة.',
  queueFailed: 'تعذر تحميل طلبات تغيير منطقة العمل.',
  status: 'حالة الطلب',
  approve: 'اعتماد منطقة العمل',
  reject: 'رفض الطلب',
  deciding: 'جارٍ حفظ القرار…',
  decisionLabel: 'سبب القرار (يظهر للمهني)',
  decisionRequired: 'أدخل سبب القرار من 3 أحرف على الأقل قبل الموافقة أو الرفض.',
  decisionFailed: 'تعذر حفظ القرار. حدّث الطلب وحاول مرة أخرى.',
  previousPage: 'الصفحة السابقة',
  nextPage: 'الصفحة التالية',
  backToProviders: 'العودة إلى المهنيين',
  openProvider: 'فتح ملف المهني',
};

export const WORK_AREA_COPY = { en, ar };

export const WORK_AREA_STATUS: Record<
  ProviderWorkAreaChangeStatus,
  Record<WorkAreaLanguage, string>
> = {
  PENDING: { en: 'Awaiting administrator approval', ar: 'بانتظار موافقة الأدمن' },
  APPROVED: { en: 'Approved', ar: 'تمت الموافقة' },
  REJECTED: { en: 'Rejected', ar: 'مرفوض' },
  CANCELLED: { en: 'Cancelled', ar: 'ملغى' },
};

export function workAreaName(area: ProviderWorkArea, lang: WorkAreaLanguage) {
  return (
    [area.city, area.countryCode ? countryName(area.countryCode, lang) : area.country]
      .filter(Boolean)
      .join(lang === 'ar' ? '، ' : ', ') || WORK_AREA_COPY[lang].noArea
  );
}

export function workAreaError(error: unknown, lang: WorkAreaLanguage, fallback: string) {
  const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
  const copy = WORK_AREA_COPY[lang];
  return status === 401
    ? copy.unauthorized
    : status === 403
      ? copy.forbidden
      : status === 404
        ? copy.unavailable
        : status === 409
          ? copy.conflict
          : fallback;
}
