// Sprint 9B.17 — every string Task 1 renders.
//
// Codes on the wire, prose here — the same rule the rest of the codebase
// follows, and the reason an Arabic and an English provider are filling in the
// same form rather than two different ones.

export type Lang = 'en' | 'ar';

export interface BasicsCopy {
  heading: string;
  /** Individual vs business. */
  typeLegend: string;
  typeHint: string;
  individual: string;
  individualHint: string;
  business: string;
  businessHint: string;
  /** Shown when switching type would change what is being asked for. */
  typeChangeTitle: string;
  typeChangeBody: string;
  typeChangeConfirm: string;
  typeChangeCancel: string;
  legalName: string;
  legalNameHint: string;
  displayName: string;
  phone: string;
  phoneInvalid: string;
  /**
   * The sentence that keeps "we have your number" from reading as "your
   * number is verified".
   *
   * Sprint 09B.29 Phase 5A — it is now the phone field's HINT rather than a
   * paragraph under it, which is where the approved screen puts it and which
   * also associates it with the input through `aria-describedby` instead of
   * leaving it as adjacent prose a screen reader never connects to the field.
   */
  phoneNotVerified: string;
  phoneVerified: string;
  verifiedLoginPhone: string;
  phoneCountryIndependent: string;
  required: string;
  saving: string;
  saved: string;
  saveFailed: string;
  saveRetry: string;
  saveConflict: string;
  offline: string;
}

export const BASICS_COPY: Record<Lang, BasicsCopy> = {
  en: {
    heading: 'Your details',
    typeLegend: 'How do you work?',
    typeHint: 'This changes what we ask for and what we need to verify.',
    individual: 'On my own',
    individualHint: 'You work as an individual tradesperson.',
    business: 'As a business',
    businessHint: 'You have a registered company.',
    typeChangeTitle: 'Change how you work?',
    typeChangeBody:
      'Switching changes the details we ask for and the documents we need to verify. Nothing you have already sent us is deleted, and anything already reviewed stays on your record.',
    typeChangeConfirm: 'Yes, change it',
    typeChangeCancel: 'Keep it as it is',
    legalName: 'Registered business name',
    legalNameHint: 'Exactly as it appears on your registration.',
    displayName: 'Customer-facing name',
    phone: 'Phone number',
    phoneInvalid: 'Choose your phone country and enter the complete number.',
    phoneNotVerified:
      'Choose your phone country, then enter your number. The calling code is added for you. You can also paste a full international number.',
    phoneVerified:
      'This is the verified phone number you used to sign in. It cannot be changed here.',
    verifiedLoginPhone: 'Verified sign-in number',
    phoneCountryIndependent: 'Changing your work location does not change this phone number.',
    required: 'Required',
    saving: 'Saving…',
    saved: 'Saved',
    saveFailed: 'Could not save',
    saveRetry: 'Try again',
    saveConflict: 'This application was changed somewhere else. Reload to see the latest version.',
    offline: 'You are offline. We will save this when you are back.',
  },
  ar: {
    heading: 'البيانات الأساسية',
    typeLegend: 'كيف تعمل؟',
    typeHint: 'هذا يغيّر ما نطلبه منك وما نحتاج إلى التحقق منه.',
    individual: 'بشكل فردي',
    individualHint: 'تعمل كحرفي مستقل.',
    business: 'كمنشأة',
    businessHint: 'لديك سجل تجاري.',
    typeChangeTitle: 'تغيير طريقة عملك؟',
    typeChangeBody:
      'التغيير يبدّل البيانات التي نطلبها والمستندات التي نحتاجها للتحقق. لن يُحذف أي شيء أرسلته سابقاً، وما تمت مراجعته يبقى في سجلك.',
    typeChangeConfirm: 'نعم، غيّرها',
    typeChangeCancel: 'إبقاؤها كما هي',
    legalName: 'الاسم التجاري المسجّل',
    legalNameHint: 'كما يظهر تماماً في السجل التجاري.',
    displayName: 'الاسم الذي يراه العملاء',
    phone: 'رقم الهاتف',
    phoneInvalid: 'اختر دولة رقم هاتفك وأدخل الرقم كاملاً.',
    phoneNotVerified:
      'اختر دولة رقم هاتفك، ثم أدخل الرقم فقط. نضيف مفتاح الدولة تلقائياً. يمكنك أيضاً لصق الرقم الدولي كاملاً.',
    phoneVerified: 'هذا رقم الهاتف الموثّق الذي استخدمته للدخول. لا يمكن تعديله هنا.',
    verifiedLoginPhone: 'رقم الدخول الموثّق',
    phoneCountryIndependent: 'تغيير دولة العمل لا يغيّر رقم هاتفك الموثّق.',
    required: 'مطلوب',
    saving: 'جارٍ الحفظ…',
    saved: 'تم الحفظ',
    saveFailed: 'تعذّر الحفظ',
    saveRetry: 'إعادة المحاولة',
    saveConflict: 'تم تعديل هذا الطلب في مكان آخر. أعد التحميل لعرض أحدث نسخة.',
    offline: 'أنت غير متصل. سنحفظ هذا عند عودة الاتصال.',
  },
};

export interface AvatarCopy {
  title: string;
  hint: string;
  previewAlt: string;
  takePhoto: string;
  choose: string;
  replace: string;
  rotate: string;
  remove: string;
  discard: string;
  processing: string;
  uploading: string;
  checking: string;
  retry: string;
  /** Keyed by the refusal code the server sends back, so a provider is told
   *  which thing went wrong rather than "upload failed". */
  failure: Record<string, string>;
}

export const AVATAR_COPY: Record<Lang, AvatarCopy> = {
  en: {
    title: 'Profile photo',
    hint: 'A clear photo of your face. Customers see this on every job.',
    previewAlt: 'Your profile photo',
    takePhoto: 'Camera',
    choose: 'Gallery',
    replace: 'Replace',
    rotate: 'Rotate',
    remove: 'Remove',
    discard: 'Discard selection',
    processing: 'Preparing your photo…',
    uploading: 'Uploading…',
    checking: 'Checking the photo…',
    retry: 'Try again',
    failure: {
      UNSUPPORTED_TYPE: 'That file is not an image we can use.',
      TOO_LARGE: 'That image is too large.',
      FILE_TOO_LARGE: 'That image is too large.',
      DECODE_FAILED: 'We could not open that image.',
      ENCODE_FAILED: 'We could not prepare that image.',
      CONTENT_MISMATCH: 'That file is not a usable image.',
      NOT_AN_AVATAR_KEY: 'That file cannot be used as a photo.',
      FILE_MISSING: 'The upload did not finish. Please try again.',
      DISALLOWED_FORMAT: 'Use a JPEG, PNG or WebP image.',
      REMOVE_FAILED: 'Could not remove the photo.',
      UPLOAD_FAILED: 'Could not upload the photo.',
      UPLOAD_UNAVAILABLE:
        'Photo uploads are temporarily unavailable. Try again later with the same photo.',
    },
  },
  ar: {
    title: 'الصورة الشخصية',
    hint: 'صورة واضحة لوجهك. يراها العملاء في كل طلب.',
    previewAlt: 'صورتك الشخصية',
    takePhoto: 'الكاميرا',
    choose: 'الاستوديو',
    replace: 'استبدال',
    rotate: 'تدوير',
    remove: 'إزالة',
    discard: 'إلغاء اختيار الصورة',
    processing: 'جارٍ تجهيز الصورة…',
    uploading: 'جارٍ الرفع…',
    checking: 'جارٍ فحص الصورة…',
    retry: 'إعادة المحاولة',
    failure: {
      UNSUPPORTED_TYPE: 'هذا الملف ليس صورة يمكننا استخدامها.',
      TOO_LARGE: 'حجم الصورة كبير جداً.',
      FILE_TOO_LARGE: 'حجم الصورة كبير جداً.',
      DECODE_FAILED: 'تعذّر فتح هذه الصورة.',
      ENCODE_FAILED: 'تعذّر تجهيز هذه الصورة.',
      CONTENT_MISMATCH: 'هذا الملف ليس صورة صالحة.',
      NOT_AN_AVATAR_KEY: 'لا يمكن استخدام هذا الملف كصورة شخصية.',
      FILE_MISSING: 'لم يكتمل الرفع. يرجى المحاولة مرة أخرى.',
      DISALLOWED_FORMAT: 'استخدم صورة بصيغة JPEG أو PNG أو WebP.',
      REMOVE_FAILED: 'تعذّرت إزالة الصورة.',
      UPLOAD_FAILED: 'تعذّر رفع الصورة.',
      UPLOAD_UNAVAILABLE: 'رفع الصور غير متاح حالياً. يمكنك إعادة المحاولة لاحقاً بالصورة نفسها.',
    },
  },
};

export const IDENTITY_COPY = {
  en: {
    title: 'Identity document',
    private: 'Private',
    hint: 'Show all four corners in a clear JPG or PNG. Only the verification team can review your document.',
    unavailable: 'Document uploads are unavailable for this account.',
    notRequired: 'Your current verification checklist does not require an ID photo.',
    scanned: 'Document saved and scanned. Identity approval is a separate step.',
    invalid: 'Choose a clear, readable JPG or PNG photo.',
    tooLarge: 'Choose a smaller JPG or PNG photo.',
  },
  ar: {
    title: 'وثيقة الهوية',
    private: 'خاص',
    hint: 'أظهر الزوايا الأربع بوضوح في صورة JPG أو PNG. يراجعها فريق التوثيق فقط.',
    unavailable: 'رفع المستندات غير متاح لهذا الحساب حالياً.',
    notRequired: 'صورة الهوية غير مطلوبة بحسب شروط التوثيق الحالية.',
    scanned: 'حُفظت الوثيقة واجتازت الفحص الأمني. اعتماد الهوية خطوة منفصلة.',
    invalid: 'اختر صورة واضحة وصالحة بصيغة JPG أو PNG.',
    tooLarge: 'اختر صورة أصغر بصيغة JPG أو PNG.',
  },
} as const;
