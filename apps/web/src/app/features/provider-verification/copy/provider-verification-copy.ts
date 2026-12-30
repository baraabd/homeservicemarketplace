import {
  DOCUMENT_KIND_LABELS,
  SCAN_STATE_LABELS,
  type Lang,
} from '../../admin-verification/copy/verification-copy';
import type { VerificationViewState } from '../verification-view-state';

// Sprint 9B.11 — every string the provider verification surface renders.
//
// REUSED from the reviewer surface: DOCUMENT_KIND_LABELS and SCAN_STATE_LABELS.
// A passport is a passport in both languages and to both audiences, and two
// copies of that map would drift the first time one was edited.
//
// NOT reused: the case-state labels. A reviewer reads "Awaiting review" as a
// queue position; a provider reads the same state as "we have your documents
// and you do not need to do anything". Same code, different audience, different
// sentence — so the provider wording lives here and the reviewer wording stays
// where it was.
//
// Codes on the wire, prose here — the same rule the whole codebase follows.

export type { Lang };
export { DOCUMENT_KIND_LABELS, SCAN_STATE_LABELS };

export const DOCUMENT_STATUS_LABELS = {
  en: {
    ...SCAN_STATE_LABELS.en,
    MANUAL_PENDING: 'Awaiting manual review',
    MANUAL_CONFIRMED: 'Image reviewed manually',
  },
  ar: {
    ...SCAN_STATE_LABELS.ar,
    MANUAL_PENDING: 'بانتظار المراجعة اليدوية',
    MANUAL_CONFIRMED: 'تمت مراجعة الصورة يدويًا',
  },
};

export interface StateCopy {
  title: string;
  body: string;
  /** Null when the state has nothing for the provider to do. Offering a button
   *  that cannot help is worse than offering none. */
  cta: string | null;
}

/** What the provider is told in each state, and what they can do about it. */
export const STATE_COPY: Record<Lang, Record<VerificationViewState, StateCopy>> = {
  en: {
    UNAVAILABLE: {
      title: 'Verification status is unavailable',
      body: 'Refresh your status to check the next step. Your saved documents have not been changed.',
      cta: null,
    },
    ACCOUNT_LOCKED: {
      title: 'Your account is closed',
      body: 'You cannot use the marketplace with this account. Contact support if you think this is wrong.',
      cta: 'Contact support',
    },
    SUSPENDED: {
      title: 'Your account is suspended',
      body: 'Verification is paused while your account is suspended. Contact support to ask for a review of this decision.',
      cta: 'Contact support',
    },
    ONBOARDING_INCOMPLETE: {
      title: 'Finish your profile first',
      body: 'Complete the sign-up steps, then we will ask for your documents.',
      cta: 'Continue sign-up',
    },
    NOT_REQUIRED: {
      title: 'No documents needed',
      body: 'You do not need to verify documents for the work you have chosen.',
      cta: null,
    },
    NOT_STARTED: {
      title: 'Verify your identity',
      body: 'Customers hire people they can trust. Send us a few documents and we will check them.',
      cta: 'Start verification',
    },
    EVIDENCE_REQUIRED: {
      title: 'Send us your documents',
      body: 'Add the documents listed below. Photos taken on your phone are fine, as long as the whole document is readable.',
      cta: 'Add a document',
    },
    MANUAL_PENDING: {
      title: DOCUMENT_STATUS_LABELS.en.MANUAL_PENDING,
      body: 'Your image is saved. Our team will check it manually. You can continue your application. Check here for any remaining steps after the review.',
      cta: null,
    },
    SCANNING: {
      title: 'We received your documents',
      body: 'No need to upload them again. This page updates automatically after the security check. If you attached them to your application, we will send them for review once all requirements are met.',
      cta: null,
    },
    SCAN_RETRY_PENDING: {
      title: 'The security check could not finish',
      body: 'Your file is saved. Automatic retries run when the scanning service is available. You do not need to upload it again. Sending for review stays unavailable until the check succeeds. Refresh the status, or contact support if it stays unchanged.',
      cta: null,
    },
    EVIDENCE_UNUSABLE: {
      title: 'One of your files cannot be used',
      body: 'Please send that document again. The details are below.',
      cta: 'Replace the document',
    },
    SUBMISSION_QUEUED: {
      title: 'Sending your identity documents',
      body: 'We are sending the documents you attached to your application for review. This page updates automatically.',
      cta: null,
    },
    READY_TO_SUBMIT: {
      title: 'Ready to send',
      body: 'Everything we asked for is here. Send it to our team and we will review it.',
      cta: 'Send for review',
    },
    PENDING_REVIEW: {
      title: 'With our team',
      body: 'We have your documents for review. We will tell you when there is an update.',
      cta: null,
    },
    CHANGES_REQUESTED: {
      title: 'We need something changed',
      body: 'Our team looked at your documents and needs one thing fixed before they can finish.',
      cta: 'Replace the document',
    },
    REJECTED: {
      title: 'We could not verify you',
      body: 'Our team could not verify your documents. The reason is below.',
      cta: 'Start again',
    },
    VERIFIED_ACTIVE: {
      title: 'You are verified',
      body: 'Your documents were accepted and you can take work.',
      cta: null,
    },
    VERIFIED_NO_ACCESS: {
      title: 'You cannot take work right now',
      body: 'Your identity is verified, but work access is not active. Contact support to check the remaining access requirements.',
      cta: 'Contact support',
    },
    REVERIFICATION_REQUIRED: {
      title: 'Your verification needs renewing',
      body: 'Your documents were accepted before, but that verification has expired. Send fresh documents to start again.',
      cta: 'Renew verification',
    },
  },
  ar: {
    UNAVAILABLE: {
      title: 'حالة التوثيق غير متاحة',
      body: 'حدّث الحالة لمعرفة الخطوة التالية. لم تتغير مستنداتك المحفوظة.',
      cta: null,
    },
    ACCOUNT_LOCKED: {
      title: 'حسابك مغلق',
      body: 'لا يمكنك استخدام المنصة بهذا الحساب. تواصل مع الدعم إذا كنت تعتقد أن هذا خطأ.',
      cta: 'تواصل مع الدعم',
    },
    SUSPENDED: {
      title: 'حسابك موقوف',
      body: 'التحقق متوقف مؤقتًا أثناء إيقاف حسابك. تواصل مع الدعم لطلب مراجعة هذا القرار.',
      cta: 'تواصل مع الدعم',
    },
    ONBOARDING_INCOMPLETE: {
      title: 'أكمل ملفك أولاً',
      body: 'أكمل خطوات التسجيل، ثم سنطلب منك مستنداتك.',
      cta: 'متابعة التسجيل',
    },
    NOT_REQUIRED: {
      title: 'لا حاجة إلى مستندات',
      body: 'لست بحاجة إلى توثيق مستندات للعمل الذي اخترته.',
      cta: null,
    },
    NOT_STARTED: {
      title: 'وثّق هويتك',
      body: 'العملاء يوظفون من يثقون به. أرسل لنا بعض المستندات وسنقوم بمراجعتها.',
      cta: 'ابدأ التوثيق',
    },
    EVIDENCE_REQUIRED: {
      title: 'أرسل لنا مستنداتك',
      body: 'أضف المستندات المذكورة أدناه. الصور المأخوذة بهاتفك مقبولة، ما دام المستند كاملاً وواضحًا.',
      cta: 'إضافة مستند',
    },
    MANUAL_PENDING: {
      title: DOCUMENT_STATUS_LABELS.ar.MANUAL_PENDING,
      body: 'حُفظت صورتك وسيراجعها فريقنا يدويًا. يمكنك متابعة طلب الانضمام والعودة هنا بعد المراجعة لاستكمال أي خطوات متبقية.',
      cta: null,
    },
    SCANNING: {
      title: 'استلمنا مستنداتك',
      body: 'لا حاجة إلى رفعها مجدداً. تتحدّث الحالة تلقائياً بعد الفحص الأمني. إذا أرفقتها بطلب الانضمام فسنرسلها للمراجعة بعد استيفاء المتطلبات.',
      cta: null,
    },
    SCAN_RETRY_PENDING: {
      title: 'تعذر إكمال فحص الأمان',
      body: 'ملفك محفوظ. تُعاد محاولة فحصه تلقائيًا عند توفر خدمة الفحص. لا حاجة إلى رفعه مجددًا. يبقى الإرسال للمراجعة غير متاح حتى نجاح الفحص. حدّث الحالة أو تواصل مع الدعم إذا استمر التعثر.',
      cta: null,
    },
    EVIDENCE_UNUSABLE: {
      title: 'أحد ملفاتك غير قابل للاستخدام',
      body: 'الرجاء إرسال ذلك المستند مرة أخرى. التفاصيل أدناه.',
      cta: 'استبدال المستند',
    },
    SUBMISSION_QUEUED: {
      title: 'جارٍ إرسال وثائق الهوية',
      body: 'نرسل الآن الوثائق التي أرفقتها بطلب الانضمام إلى فريق المراجعة. ستتحدّث الحالة تلقائيًا.',
      cta: null,
    },
    READY_TO_SUBMIT: {
      title: 'جاهز للإرسال',
      body: 'كل ما طلبناه موجود. أرسله إلى فريقنا وسنقوم بمراجعته.',
      cta: 'إرسال للمراجعة',
    },
    PENDING_REVIEW: {
      title: 'لدى فريقنا',
      body: 'استلمنا مستنداتك للمراجعة. سنخبرك عند توفر تحديث.',
      cta: null,
    },
    CHANGES_REQUESTED: {
      title: 'نحتاج إلى تعديل',
      body: 'راجع فريقنا مستنداتك ويحتاج إلى تصحيح أمر واحد قبل أن يتمكن من الإنهاء.',
      cta: 'استبدال المستند',
    },
    REJECTED: {
      title: 'تعذّر توثيقك',
      body: 'لم يتمكن فريقنا من توثيق مستنداتك. السبب موضح أدناه.',
      cta: 'ابدأ من جديد',
    },
    VERIFIED_ACTIVE: {
      title: 'تم توثيقك',
      body: 'تم قبول مستنداتك ويمكنك استلام الأعمال.',
      cta: null,
    },
    VERIFIED_NO_ACCESS: {
      title: 'لا يمكنك استلام أعمال حالياً',
      body: 'هويتك موثّقة، لكن صلاحية العمل غير مفعّلة. تواصل مع الدعم لمعرفة متطلبات التفعيل المتبقية.',
      cta: 'تواصل مع الدعم',
    },
    REVERIFICATION_REQUIRED: {
      title: 'توثيقك بحاجة إلى تجديد',
      body: 'تم قبول مستنداتك سابقًا، لكن صلاحية ذلك التوثيق انتهت. أرسل مستندات حديثة للبدء من جديد.',
      cta: 'تجديد التوثيق',
    },
  },
};

/** The application still has its own next step after the document step ends.
 * These messages do not grant permissions or change a verification decision. */
export const NEXT_STEP_COPY: Record<
  Lang,
  Record<'resume' | 'pending' | 'workAccess', StateCopy>
> = {
  en: {
    resume: {
      title: 'Complete your joining application',
      body: 'The document step is complete. Review the requested application changes, finish any remaining details and send your application for Admin approval.',
      cta: 'Review and send application',
    },
    pending: {
      title: 'Your application is awaiting review',
      body: 'The document step is complete. Your joining application still needs Admin approval before you can start work. You can follow its status here.',
      cta: 'View application status',
    },
    workAccess: {
      title: 'Work access is not active',
      body: 'No documents are required for this work. Contact support to check the remaining work-access requirements.',
      cta: 'Contact support',
    },
  },
  ar: {
    resume: {
      title: 'أكمل طلب انضمامك',
      body: 'اكتملت خطوة المستندات. راجع التعديلات المطلوبة في طلب الانضمام، وأكمل أي بيانات متبقية، ثم أرسل الطلب إلى الإدارة للموافقة عليه.',
      cta: 'مراجعة طلب الانضمام وإرساله',
    },
    pending: {
      title: 'طلب انضمامك بانتظار المراجعة',
      body: 'اكتملت خطوة المستندات. ما زال طلب انضمامك بحاجة إلى موافقة الإدارة قبل بدء العمل. يمكنك متابعة حالته من هنا.',
      cta: 'متابعة حالة طلب الانضمام',
    },
    workAccess: {
      title: 'صلاحية العمل غير مفعّلة',
      body: 'لا تُطلب مستندات للعمل الذي اخترته. تواصل مع الدعم لمعرفة متطلبات تفعيل صلاحية العمل المتبقية.',
      cta: 'تواصل مع الدعم',
    },
  },
};

/** Why a reviewer asked for something, in the provider's own language.
 *
 *  Every code is written as a THING TO DO where one exists. "Document
 *  illegible" is a classification; "we could not read it — send a clearer
 *  photo" is something a person can act on, and the person reading it is
 *  usually anxious. */
export const REASON_COPY: Record<Lang, Record<string, string>> = {
  en: {
    DOCUMENT_MISSING: 'A document we asked for is missing.',
    DOCUMENT_ILLEGIBLE: 'We could not read it. Send a clearer photo in good light.',
    DOCUMENT_EXPIRED: 'That document has expired. Send a current one.',
    DOCUMENT_MISMATCH: 'The details do not match your profile.',
    SUSPECTED_FORGERY: 'We could not accept that document.',
    DUPLICATE_IDENTITY: 'These documents are already used by another account.',
    BUSINESS_NOT_REGISTERED: 'We could not find that business registration.',
    REPRESENTATIVE_NOT_AUTHORIZED: 'We need proof that you may act for this business.',
    LICENSE_MISSING_FOR_CATEGORY: 'A trade licence is missing for one of your services.',
    LICENSE_EXPIRED: 'Your trade licence has expired.',
    POLICY_PERIOD_ELAPSED: 'It has been a while since you were verified.',
    TRUST_AND_SAFETY_ACTION: 'Your verification was withdrawn.',
    PROVIDER_REQUESTED: 'You asked us to withdraw your verification.',
    DOCUMENTS_COMPLETE_AND_LEGIBLE: 'Your documents were accepted.',
    OTHER: 'Our team needs another look at your documents.',
  },
  ar: {
    DOCUMENT_MISSING: 'أحد المستندات المطلوبة غير موجود.',
    DOCUMENT_ILLEGIBLE: 'لم نتمكن من قراءته. أرسل صورة أوضح في إضاءة جيدة.',
    DOCUMENT_EXPIRED: 'انتهت صلاحية هذا المستند. أرسل مستندًا ساريًا.',
    DOCUMENT_MISMATCH: 'البيانات لا تطابق ملفك الشخصي.',
    SUSPECTED_FORGERY: 'لم نتمكن من قبول ذلك المستند.',
    DUPLICATE_IDENTITY: 'هذه المستندات مستخدمة بالفعل في حساب آخر.',
    BUSINESS_NOT_REGISTERED: 'لم نتمكن من العثور على هذا السجل التجاري.',
    REPRESENTATIVE_NOT_AUTHORIZED: 'نحتاج إلى إثبات أنه يحق لك التصرف باسم هذا النشاط.',
    LICENSE_MISSING_FOR_CATEGORY: 'رخصة المهنة غير موجودة لإحدى خدماتك.',
    LICENSE_EXPIRED: 'انتهت صلاحية رخصة المهنة.',
    POLICY_PERIOD_ELAPSED: 'مضى وقت طويل منذ توثيقك.',
    TRUST_AND_SAFETY_ACTION: 'تم سحب توثيقك.',
    PROVIDER_REQUESTED: 'طلبت منا سحب توثيقك.',
    DOCUMENTS_COMPLETE_AND_LEGIBLE: 'تم قبول مستنداتك.',
    OTHER: 'يحتاج فريقنا إلى إعادة النظر في مستنداتك.',
  },
};

/** Labels for the five axes, which the UI must keep visibly apart. */
export const AXIS_COPY: Record<Lang, Record<string, string>> = {
  en: {
    heading: 'Your status',
    onboardingComplete: 'Profile complete',
    identityVerified: 'Identity verified',
    workAccessActive: 'Can take work',
    vip: 'VIP',
    featured: 'Featured',
    yes: 'Yes',
    no: 'Not yet',
    badgeNote:
      'VIP and Featured are recognition only. They do not affect whether you can take work.',
  },
  ar: {
    heading: 'حالتك',
    onboardingComplete: 'الملف مكتمل',
    identityVerified: 'الهوية موثّقة',
    workAccessActive: 'يمكنك استلام الأعمال',
    vip: 'VIP',
    featured: 'مميّز',
    yes: 'نعم',
    no: 'ليس بعد',
    badgeNote: 'VIP و«مميّز» تقديرية فقط. لا تؤثر على إمكانية استلامك للأعمال.',
  },
};

/** Shared UI chrome for this surface. */
export const UI_COPY: Record<Lang, Record<string, string>> = {
  en: {
    loading: 'Loading your verification',
    loadFailed: 'We could not load your verification.',
    startFailed: 'We could not start verification. Try again.',
    policyUnavailable:
      'We could not determine which documents you need. No file was sent. Check your work area and contact support if this continues.',
    submitFailed: 'We could not send your documents for review. Your files are kept; try again.',
    profileRequired:
      'Complete the missing details in your application, then return here to send your documents for review.',
    termsRequired:
      'Review and accept the current terms in your application, then return here to send your documents for review.',
    profileAndTermsRequired:
      'Complete the missing application details and accept the current terms, then return here to send your documents for review.',
    returnToApplication: 'Return to application',
    openWorkspace: 'Open workspace',
    applicationNext:
      'Your identity documents are with our team. Return to your application to complete any remaining steps and send it for review.',
    uploadFailed: 'We could not upload this document. Try again.',
    uploadUnavailable:
      'Document uploads are temporarily unavailable. You can try again with the same file.',
    uploadStorageBlocked:
      'We couldn’t save your document in private storage. Keep your file and contact support if this continues.',
    uploadInvalid: 'Choose a readable JPG, PNG or PDF file.',
    uploadTooLarge: 'Choose a smaller JPG, PNG or PDF file.',
    uploadLimit: 'You reached the document limit. Contact support if another file is required.',
    uploadRestricted: 'This document can no longer be uploaded. Check your verification status.',
    uploadHint: 'JPG, PNG or PDF. Only the verification team can review your document.',
    savingUpload: 'Saving your document…',
    resubmit: 'Send updates for review',
    retry: 'Try again',
    refresh: 'Refresh status',
    contactSupport: 'Contact support',
    scanRetryNote:
      'This file is saved. Automatic retries run when the scanning service is available; this technical failure does not require a replacement.',
    offline: 'You are offline. Reconnect to continue verification.',
    documentsHeading: 'Your documents',
    requirementsHeading: 'What we need',
    noDocuments: 'Nothing sent yet.',
    replace: 'Replace',
    reasonHeading: 'What our team said',
    submitting: 'Sending',
    uploadLabel: 'Choose a document file',
  },
  ar: {
    loading: 'جارٍ تحميل حالة التوثيق',
    loadFailed: 'تعذر تحميل حالة التوثيق.',
    startFailed: 'تعذر بدء التوثيق. أعد المحاولة.',
    policyUnavailable:
      'تعذّر تحديد مستندات التوثيق المطلوبة. لم نرسل أي ملف. راجع نطاق عملك وتواصل مع الدعم إذا استمرت المشكلة.',
    submitFailed: 'تعذر إرسال مستنداتك للمراجعة. ملفاتك محفوظة؛ أعد المحاولة.',
    profileRequired:
      'أكمل البيانات الناقصة في طلب الانضمام، ثم عد إلى هنا لإرسال مستنداتك للمراجعة.',
    termsRequired:
      'راجع الشروط الحالية ووافق عليها في طلب الانضمام، ثم عد إلى هنا لإرسال مستنداتك للمراجعة.',
    profileAndTermsRequired:
      'أكمل بيانات طلب الانضمام الناقصة ووافق على الشروط الحالية، ثم عد إلى هنا لإرسال مستنداتك للمراجعة.',
    returnToApplication: 'العودة إلى طلب الانضمام',
    openWorkspace: 'فتح مساحة العمل',
    applicationNext:
      'مستندات هويتك لدى فريقنا. عد إلى طلب الانضمام لاستكمال الخطوات المتبقية وإرساله للمراجعة.',
    uploadFailed: 'تعذر رفع هذا المستند. أعد المحاولة.',
    uploadUnavailable: 'خدمة رفع المستندات غير متاحة حالياً. يمكنك إعادة المحاولة بالملف نفسه.',
    uploadStorageBlocked:
      'تعذّر حفظ المستند في مساحة التخزين الخاصة. احتفظ بالملف وتواصل مع الدعم إذا استمر الخطأ.',
    uploadInvalid: 'اختر ملفاً واضحاً بصيغة JPG أو PNG أو PDF.',
    uploadTooLarge: 'اختر ملفاً أصغر بصيغة JPG أو PNG أو PDF.',
    uploadLimit: 'بلغت الحد الأقصى للمستندات. تواصل مع الدعم إذا طُلب منك مستند آخر.',
    uploadRestricted: 'لم يعد رفع هذا المستند متاحاً. راجع حالة التوثيق.',
    uploadHint: 'اختر ملفاً بصيغة JPG أو PNG أو PDF. يراجع مستندك فريق التوثيق فقط.',
    savingUpload: 'جارٍ حفظ المستند…',
    resubmit: 'إرسال التعديلات للمراجعة',
    retry: 'أعد المحاولة',
    refresh: 'تحديث الحالة',
    contactSupport: 'تواصل مع الدعم',
    scanRetryNote:
      'هذا الملف محفوظ. تُعاد محاولة فحص الأمان تلقائيًا عند توفر خدمة الفحص؛ لا يلزم استبداله بسبب تعذر الفحص.',
    offline: 'أنت غير متصل. أعد الاتصال لمتابعة التوثيق.',
    documentsHeading: 'مستنداتك',
    requirementsHeading: 'ما نحتاجه',
    noDocuments: 'لم يتم إرسال أي شيء بعد.',
    replace: 'استبدال',
    reasonHeading: 'ما قاله فريقنا',
    submitting: 'جارٍ الإرسال',
    uploadLabel: 'اختر ملف المستند',
  },
};

/** A reason code in the provider's language, falling back rather than showing
 *  a raw identifier to someone who cannot act on it. */
export function reasonText(lang: Lang, code: string | null): string {
  if (!code) return REASON_COPY[lang].OTHER;
  return REASON_COPY[lang][code] ?? REASON_COPY[lang].OTHER;
}
