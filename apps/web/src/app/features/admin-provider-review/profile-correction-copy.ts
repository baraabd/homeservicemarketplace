import type {
  AdminProviderReviewTaskId,
  ProviderProfileCorrectionField,
  ProviderProfileCorrectionStatus,
} from '@homeservicemarketplace/contracts';

export const PROFILE_CORRECTION_FIELDS = {
  en: {
    displayName: 'Display name',
    headline: 'Profile headline',
    bio: 'Professional biography',
    yearsOfExperience: 'Years of experience',
    professionSince: 'Working in the profession since',
  },
  ar: {
    displayName: 'الاسم الظاهر',
    headline: 'عنوان الملف',
    bio: 'النبذة المهنية',
    yearsOfExperience: 'سنوات الخبرة',
    professionSince: 'بداية العمل بالمهنة',
  },
} satisfies Record<'en' | 'ar', Record<ProviderProfileCorrectionField, string>>;

export const PROFILE_CORRECTION_STATUS = {
  en: {
    REQUESTED: 'Awaiting provider correction',
    SUBMITTED: 'Awaiting your decision',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    CANCELLED: 'Cancelled',
  },
  ar: {
    REQUESTED: 'بانتظار تصحيح المهني',
    SUBMITTED: 'بانتظار قرارك',
    APPROVED: 'تمت الموافقة',
    REJECTED: 'مرفوض',
    CANCELLED: 'ملغى',
  },
} satisfies Record<'en' | 'ar', Record<ProviderProfileCorrectionStatus, string>>;

export const PROFILE_CORRECTION_COPY = {
  en: {
    title: 'Profile corrections',
    hint: 'Ask the provider to update the selected information, then review their response here. Approved profile values and work access stay unchanged until you approve the response.',
    request: 'Request a correction from the provider',
    approve: 'Approve corrected information',
    reject: 'Reject corrected information',
    cancelRequest: 'Cancel correction request',
    message: 'Message to the provider',
    messageHint:
      'Explain what needs changing or why you made this decision. The provider can read this message.',
    instruction: 'Requested correction',
    response: 'Provider response',
    decision: 'Decision explanation',
    previous: 'Approved information when requested',
    proposed: 'Information proposed by the provider',
    confirm: 'Send to provider',
    confirmDecision: 'Record decision',
    close: 'Cancel',
    saving: 'Recording…',
    empty: 'No correction requests for these fields.',
    required: 'Write a clear message of 3–2000 characters.',
    fields: 'Fields to correct',
    failed:
      'The request could not be confirmed. Your message has been kept. Retry when the connection is restored.',
    unavailable:
      'Profile correction requests could not be loaded. Refresh before making a decision.',
    stale:
      'This profile or request changed, or your access is unavailable. Your message is kept. Close this dialog and refresh before deciding again.',
    recorded: 'The request or decision was recorded and is visible to the provider.',
    refreshFailed:
      'The decision was recorded, but the profile could not be refreshed. Refresh the page; do not send the decision again.',
    refresh: 'Refresh corrections',
    loading: 'Loading profile corrections…',
    activeElsewhere:
      'An active correction request already exists. Review it before requesting another correction.',
    openActive: 'Open the active correction',
    permission: 'Your account cannot request profile corrections for this provider.',
    notAccepted: 'Use the joining application review to request corrections before acceptance.',
    selfReview: 'Another authorised administrator must review your profile.',
    accountIneligible: 'Resolve the account restriction before requesting profile corrections.',
    historyLimit: 'The latest 50 correction requests are shown.',
    missing: 'Not provided',
  },
  ar: {
    title: 'تصحيحات الملف',
    hint: 'اطلب من المهني تعديل المعلومات المحددة، ثم راجع رده هنا. تبقى بيانات الملف المعتمدة وصلاحية العمل كما هي حتى توافق على الرد.',
    request: 'طلب تصحيح من المهني',
    approve: 'اعتماد المعلومات المصححة',
    reject: 'رفض المعلومات المصححة',
    cancelRequest: 'إلغاء طلب التصحيح',
    message: 'رسالة إلى المهني',
    messageHint: 'وضّح المطلوب تعديله أو سبب قرارك. يستطيع المهني قراءة هذه الرسالة.',
    instruction: 'التصحيح المطلوب',
    response: 'رد المهني',
    decision: 'توضيح القرار',
    previous: 'المعلومات المعتمدة عند الطلب',
    proposed: 'المعلومات المقترحة من المهني',
    confirm: 'إرسال إلى المهني',
    confirmDecision: 'تسجيل القرار',
    close: 'إلغاء',
    saving: 'جارٍ التسجيل…',
    empty: 'لا توجد طلبات تصحيح لهذه الحقول.',
    required: 'اكتب رسالة واضحة من 3 إلى 2000 حرف.',
    fields: 'الحقول المطلوب تصحيحها',
    failed: 'تعذر تأكيد الطلب. احتفظنا برسالتك؛ أعد المحاولة بعد عودة الاتصال.',
    unavailable: 'تعذر تحميل طلبات تصحيح الملف. حدّثها قبل اتخاذ قرار.',
    stale:
      'تغير الملف أو الطلب، أو تعذر التحقق من صلاحيتك. احتفظنا برسالتك. أغلق النافذة وحدّث البيانات قبل اتخاذ قرار جديد.',
    recorded: 'تم تسجيل الطلب أو القرار، وهو ظاهر للمهني.',
    refreshFailed: 'تم تسجيل القرار لكن تعذر تحديث الملف. حدّث الصفحة دون إرسال القرار مرة أخرى.',
    refresh: 'تحديث التصحيحات',
    loading: 'جارٍ تحميل تصحيحات الملف…',
    activeElsewhere: 'يوجد طلب تصحيح قائم بالفعل. راجعه قبل إرسال طلب جديد.',
    openActive: 'فتح طلب التصحيح القائم',
    permission: 'لا يملك حسابك صلاحية طلب تصحيح ملف هذا المهني.',
    notAccepted: 'استخدم مراجعة طلب الانضمام لطلب التصحيحات قبل الموافقة عليه.',
    selfReview: 'يجب أن يراجع ملفك أدمن مخوّل آخر.',
    accountIneligible: 'عالج القيود على الحساب قبل طلب تصحيح الملف.',
    historyLimit: 'تظهر أحدث 50 طلب تصحيح.',
    missing: 'لم يُضف',
  },
};

export function profileCorrectionTask(
  field: ProviderProfileCorrectionField,
): AdminProviderReviewTaskId {
  return field === 'displayName'
    ? 'BASICS_IDENTITY'
    : field === 'yearsOfExperience' || field === 'professionSince'
      ? 'SERVICES_EXPERIENCE'
      : 'PORTFOLIO';
}
