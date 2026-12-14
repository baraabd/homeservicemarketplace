import {
  DOCUMENT_KIND_LABELS,
  SCAN_STATE_LABELS,
  type Lang,
} from '../../admin-verification/copy/verification-copy';
import type { RenewalStep, VerificationViewState } from '../verification-view-state';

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
    SCANNING: {
      title: 'Files awaiting a security check',
      body: 'Your files are waiting for the security check. This page updates automatically. After the check succeeds, send your documents for review. If the status does not change, contact support.',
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
      body: 'Your previous verification has expired. Start a new request, upload a valid ID and send it for review after the security check.',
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
    SCANNING: {
      title: 'ملفاتك بانتظار فحص الأمان',
      body: 'ملفاتك بانتظار فحص الأمان. تُحدّث هذه الصفحة تلقائيًا. بعد نجاح الفحص، أرسل مستنداتك للمراجعة. إذا لم تتغير الحالة، تواصل مع الدعم.',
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
      body: 'انتهت صلاحية التوثيق السابق. ابدأ طلبًا جديدًا، وارفع هوية سارية، ثم أرسلها للإدارة بعد اجتياز فحص الأمان.',
      cta: 'تجديد التوثيق',
    },
  },
};

/** Renewal is a new case. Keep first-time onboarding copy separate, especially
 * when explaining whether the new documents have reached a reviewer. */
interface RenewalCopy {
  heading: string;
  steps: Record<RenewalStep, string>;
  complete: string;
  suspended: string;
  submittedAt: string;
  states: Partial<Record<VerificationViewState, StateCopy>>;
}

export const RENEWAL_COPY: Record<Lang, RenewalCopy> = {
  en: {
    heading: 'Identity renewal',
    steps: { upload: 'Upload', scan: 'File check', send: 'Send', review: 'Review' },
    complete: 'Complete',
    suspended:
      'Your work access remains suspended. Renewing your identity does not lift the suspension.',
    submittedAt: 'Sent for review',
    states: {
      EVIDENCE_REQUIRED: {
        title: 'Upload a current document',
        body: 'Show all four corners and make sure the details and expiry date are easy to read. Previous files are not included in this request.',
        cta: 'Upload new document',
      },
      SCANNING: {
        title: 'Checking your upload',
        body: 'Your file is saved. This page updates automatically. Once the security check finishes, send the document for review.',
        cta: null,
      },
      READY_TO_SUBMIT: {
        title: 'Ready to send your new documents',
        body: 'The security check passed. Check your files, then send them to an administrator to verify your identity.',
        cta: 'Send for review',
      },
      PENDING_REVIEW: {
        title: 'Renewal sent for review',
        body: 'An administrator will review your new documents. No further upload is needed now. You can follow the decision here.',
        cta: null,
      },
    },
  },
  ar: {
    heading: 'تجديد توثيق الهوية',
    steps: { upload: 'الرفع', scan: 'فحص الأمان', send: 'الإرسال', review: 'المراجعة' },
    complete: 'مكتمل',
    suspended: 'تبقى صلاحية العمل معلّقة. تجديد الهوية لا يرفع التعليق تلقائيًا.',
    submittedAt: 'تاريخ الإرسال',
    states: {
      EVIDENCE_REQUIRED: {
        title: 'ارفع وثيقة سارية الصلاحية',
        body: 'أظهر زوايا الوثيقة الأربع وتأكد من وضوح البيانات وتاريخ الانتهاء. لن تُرفق الملفات السابقة بهذا الطلب.',
        cta: 'رفع وثيقة جديدة',
      },
      SCANNING: {
        title: 'جارٍ فحص الملف',
        body: 'حُفظ ملفك وستتحدّث الصفحة تلقائيًا. بعد اجتياز فحص الأمان، أرسل الوثيقة إلى الإدارة للمراجعة.',
        cta: null,
      },
      READY_TO_SUBMIT: {
        title: 'وثائقك الجديدة جاهزة للإرسال',
        body: 'اجتازت الملفات فحص الأمان. تأكّد من اختيار الوثائق الصحيحة، ثم أرسلها إلى الإدارة للتحقق من هويتك.',
        cta: 'إرسال للمراجعة',
      },
      PENDING_REVIEW: {
        title: 'أُرسل طلب التجديد للمراجعة',
        body: 'استلمت الإدارة وثائقك الجديدة لمراجعتها. لا يلزم رفعها مرة أخرى. يمكنك متابعة القرار هنا.',
        cta: null,
      },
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
    fileTypes: 'Choose a JPEG, PNG or PDF file.',
    fileTooLarge: 'The file is too large. Choose a smaller, readable copy.',
    fileChanged: 'Your request changed. Check the current step and choose the file again.',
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
    replaced: 'Replaced',
    reasonHeading: 'What our team said',
    submitting: 'Sending',
    starting: 'Starting verification…',
    uploading: 'Uploading document…',
    uploadLabel: 'Choose a document file',
  },
  ar: {
    loading: 'جارٍ تحميل حالة التوثيق',
    loadFailed: 'تعذر تحميل حالة التوثيق.',
    startFailed: 'تعذر بدء التوثيق. أعد المحاولة.',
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
    fileTypes: 'اختر ملفًا بصيغة JPEG أو PNG أو PDF.',
    fileTooLarge: 'حجم الملف كبير جدًا. اختر نسخة أصغر مع الحفاظ على وضوحها.',
    fileChanged: 'تغيّر الطلب. راجع الخطوة الحالية واختر الملف من جديد.',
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
    replaced: 'تم استبداله',
    reasonHeading: 'ما قاله فريقنا',
    submitting: 'جارٍ الإرسال',
    starting: 'جارٍ بدء التوثيق…',
    uploading: 'جارٍ رفع الوثيقة…',
    uploadLabel: 'اختر ملف المستند',
  },
};

/** A reason code in the provider's language, falling back rather than showing
 *  a raw identifier to someone who cannot act on it. */
export function reasonText(lang: Lang, code: string | null): string {
  if (!code) return REASON_COPY[lang].OTHER;
  return REASON_COPY[lang][code] ?? REASON_COPY[lang].OTHER;
}
