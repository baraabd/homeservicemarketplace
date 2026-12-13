// Sprint 9B.10 — every string the portfolio surface renders, in both languages.
//
// Same shape as the onboarding wizard's `wizard-copy.ts`, and for the same two
// reasons recorded there:
//
//   1. Inline ternaries at every label make a component unreadable and let an
//      Arabic string quietly go missing behind a conditional nobody re-reads.
//   2. A test can assert both maps have identical keys, which is the only way
//      an untranslated string is caught before an Arabic reader sees an
//      English label.
//
// Codes on the wire, prose here. The server sends `LIMIT_REACHED`, not a
// sentence, so an Arabic client and an English client are always refused for
// the same reason.

export type Lang = 'en' | 'ar';

/** Refusal codes the API can return from the portfolio routes. */
export type PortfolioErrorCode =
  | 'LIMIT_REACHED'
  | 'FILE_TOO_LARGE'
  | 'DISALLOWED_FORMAT'
  | 'NOT_A_PORTFOLIO_KEY'
  | 'PUBLICATION_RIGHT_NOT_ACKNOWLEDGED'
  | 'UPLOAD_FAILED'
  | 'UPLOAD_EXPIRED'
  | 'UPLOAD_REJECTED'
  | 'UPLOAD_CONFLICT'
  | 'UPLOAD_TIMEOUT'
  | 'UPLOAD_CANCELLED'
  | 'INVALID_IMAGE'
  | 'UPLOAD_NOT_RESERVED'
  | 'DEPENDENCY_UNAVAILABLE'
  | 'CONFLICT'
  | 'UNKNOWN';

export const PORTFOLIO_COPY: Record<Lang, Record<string, string>> = {
  en: {
    sectionTitle: 'Your work',
    sectionSubtitle: 'Photos of finished jobs help customers choose you.',

    emptyTitle: 'No photos yet',
    emptyBody: 'Add a few photos of work you have finished. Customers see these on your profile.',

    addButton: 'Add photo',
    fileInputLabel: 'Choose a photo file',
    addAnother: 'Add another',
    slotsRemaining: 'photos left',
    limitReachedNotice: 'You have reached the maximum number of photos.',

    preparing: 'Preparing photo',
    uploading: 'Uploading',
    saving: 'Saving to your gallery',
    uploadRetry: 'Try again',
    uploadCancel: 'Cancel',

    consentHint: 'A customer’s home may be in it. Ask them first.',

    captionLabel: 'Caption',
    captionPlaceholder: 'e.g. Kitchen tap replaced',
    descriptionLabel: 'Details',
    categoryLabel: 'Service',
    save: 'Save',
    cancel: 'Cancel',
    edit: 'Edit',

    moveUp: 'Move earlier',
    moveDown: 'Move later',
    reorderHint: 'The first photo is the one customers see first.',

    delete: 'Remove',
    deleteConfirmTitle: 'Remove this photo?',
    deleteConfirmBody: 'It will no longer appear on your profile. This cannot be undone.',
    deleteConfirm: 'Remove',
    deleteCancel: 'Keep it',

    moderationPending: 'Being checked',
    moderationApproved: 'Visible to customers',
    moderationRejected: 'Not published',

    loading: 'Loading your photos',
    loadFailed: 'We could not load your photos.',
    retry: 'Try again',
    imageLoading: 'Loading photo',
    imageUnavailable: 'Photo unavailable. Try loading it again or upload a replacement.',
    imageUnavailableHelp:
      'If a photo is still unavailable, restore the original file or upload a replacement.',
    imageLoadFailed: 'We could not load this photo. Try again.',
    imageLoadingShort: 'Loading…',
    imageUnavailableShort: 'Unavailable',
    imageLoadFailedShort: 'Load failed',
    retryImages: 'Reload photos',

    errLIMIT_REACHED: 'You have reached the maximum number of photos.',
    errFILE_TOO_LARGE: 'That photo is too large. Try a smaller one.',
    errDISALLOWED_FORMAT: 'That file type is not supported. Use a JPEG, PNG or WebP image.',
    errNOT_A_PORTFOLIO_KEY: 'That file could not be published. Please pick it again.',
    errPUBLICATION_RIGHT_NOT_ACKNOWLEDGED: 'Confirm you may publish this photo first.',
    errUPLOAD_FAILED: 'The upload did not finish. Check your connection and try again.',
    errUPLOAD_EXPIRED: 'That upload link expired. Try again to get a new link.',
    errUPLOAD_REJECTED: 'The server could not accept this upload. Please try again.',
    errUPLOAD_CONFLICT: 'That upload link has already been used. Try again to upload the photo.',
    errUPLOAD_TIMEOUT: 'The upload took too long. Please try again.',
    errUPLOAD_CANCELLED: 'The upload was cancelled. You can try again.',
    errINVALID_IMAGE: 'That photo could not be read. Choose a valid JPEG, PNG or WebP image.',
    errUPLOAD_NOT_RESERVED: 'That upload expired. Try again to upload the photo again.',
    errDEPENDENCY_UNAVAILABLE: 'Photo storage is temporarily unavailable. Please try again.',
    errCONFLICT: 'Your photos changed during saving. Please try again.',
    errUNKNOWN: 'Something went wrong. Please try again.',
  },
  ar: {
    sectionTitle: 'أعمالك',
    sectionSubtitle: 'صور الأعمال المنجزة تساعد العملاء على اختيارك.',

    emptyTitle: 'لا توجد صور بعد',
    emptyBody: 'أضف بعض صور الأعمال التي أنجزتها. يراها العملاء في ملفك الشخصي.',

    addButton: 'إضافة صورة',
    fileInputLabel: 'اختر ملف صورة',
    addAnother: 'إضافة صورة أخرى',
    slotsRemaining: 'صورة متبقية',
    limitReachedNotice: 'لقد وصلت إلى الحد الأقصى لعدد الصور.',

    preparing: 'جارٍ تجهيز الصورة',
    uploading: 'جارٍ الرفع',
    saving: 'جارٍ حفظ الصورة في معرض أعمالك',
    uploadRetry: 'أعد المحاولة',
    uploadCancel: 'إلغاء',

    consentHint: 'قد يظهر فيها منزل عميل. اسأله أولاً.',

    captionLabel: 'التسمية',
    captionPlaceholder: 'مثال: تبديل حنفية المطبخ',
    descriptionLabel: 'التفاصيل',
    categoryLabel: 'الخدمة',
    save: 'حفظ',
    cancel: 'إلغاء',
    edit: 'تعديل',

    moveUp: 'تقديم',
    moveDown: 'تأخير',
    reorderHint: 'الصورة الأولى هي التي يراها العملاء أولاً.',

    delete: 'إزالة',
    deleteConfirmTitle: 'إزالة هذه الصورة؟',
    deleteConfirmBody: 'لن تظهر بعد الآن في ملفك الشخصي. لا يمكن التراجع عن هذا.',
    deleteConfirm: 'إزالة',
    deleteCancel: 'الاحتفاظ بها',

    moderationPending: 'قيد المراجعة',
    moderationApproved: 'ظاهرة للعملاء',
    moderationRejected: 'غير منشورة',

    loading: 'جارٍ تحميل صورك',
    loadFailed: 'تعذر تحميل صورك.',
    retry: 'أعد المحاولة',
    imageLoading: 'جارٍ تحميل الصورة',
    imageUnavailable: 'الصورة غير متاحة. أعد تحميلها أو ارفع صورة بديلة.',
    imageUnavailableHelp: 'إذا بقيت الصورة غير متاحة، استعد الملف الأصلي أو ارفع صورة بديلة.',
    imageLoadFailed: 'تعذر تحميل هذه الصورة. أعد المحاولة.',
    imageLoadingShort: 'جارٍ التحميل…',
    imageUnavailableShort: 'غير متاحة',
    imageLoadFailedShort: 'تعذر التحميل',
    retryImages: 'إعادة تحميل الصور',

    errLIMIT_REACHED: 'لقد وصلت إلى الحد الأقصى لعدد الصور.',
    errFILE_TOO_LARGE: 'هذه الصورة كبيرة جدًا. جرّب صورة أصغر.',
    errDISALLOWED_FORMAT: 'نوع الملف غير مدعوم. استخدم صورة JPEG أو PNG أو WebP.',
    errNOT_A_PORTFOLIO_KEY: 'تعذر نشر هذا الملف. الرجاء اختياره مرة أخرى.',
    errPUBLICATION_RIGHT_NOT_ACKNOWLEDGED: 'أكّد أولاً أنه يحق لك نشر هذه الصورة.',
    errUPLOAD_FAILED: 'لم يكتمل الرفع. تحقق من اتصالك وأعد المحاولة.',
    errUPLOAD_EXPIRED: 'انتهت صلاحية رابط الرفع. أعد المحاولة للحصول على رابط جديد.',
    errUPLOAD_REJECTED: 'تعذر على الخادم قبول هذا الرفع. أعد المحاولة.',
    errUPLOAD_CONFLICT: 'استُخدم رابط الرفع سابقًا. أعد المحاولة لرفع الصورة.',
    errUPLOAD_TIMEOUT: 'استغرق الرفع وقتًا طويلًا. أعد المحاولة.',
    errUPLOAD_CANCELLED: 'أُلغي الرفع. يمكنك إعادة المحاولة.',
    errINVALID_IMAGE: 'تعذر قراءة الصورة. اختر صورة سليمة بصيغة JPEG أو PNG أو WebP.',
    errUPLOAD_NOT_RESERVED: 'انتهت صلاحية الرفع. أعد المحاولة لرفع الصورة مجددًا.',
    errDEPENDENCY_UNAVAILABLE: 'خدمة حفظ الصور غير متاحة مؤقتًا. أعد المحاولة.',
    errCONFLICT: 'تغير معرض الصور أثناء الحفظ. أعد المحاولة.',
    errUNKNOWN: 'حدث خطأ ما. الرجاء المحاولة مرة أخرى.',
  },
};

/** Localised text for a refusal code, falling back to the generic message so an
 *  unrecognised code never renders as a raw identifier to a provider. */
export function portfolioErrorText(lang: Lang, code: string | undefined): string {
  const copy = PORTFOLIO_COPY[lang];
  // The presign endpoint can include a more specific operator diagnostic.
  // Keep the provider's recovery message the same as a failed transfer.
  if (
    code === 'MEDIA_STORAGE_UNAVAILABLE' ||
    code === 'MEDIA_STORAGE_ACCESS_DENIED' ||
    code === 'MEDIA_STORAGE_MISCONFIGURED'
  )
    return copy.errDEPENDENCY_UNAVAILABLE;
  return copy[`err${code ?? 'UNKNOWN'}`] ?? copy.errUNKNOWN;
}
