import type {
  AdminProviderReview,
  AdminVerificationCase,
  AdminVerificationDocument,
} from '@homeservicemarketplace/contracts';

export const IDENTITY_SCAN_REFRESH_MS = 5_000;

const IDENTITY_RETRY_REFRESH_MS = 30_000;

function retained(document: AdminVerificationDocument) {
  return (
    !document.evidenceDeletedAt &&
    (!document.retentionState || document.retentionState === 'ACTIVE')
  );
}

/** Server permission is mandatory even for clean, retained evidence. */
export function canOpenIdentityDocument(document: AdminVerificationDocument) {
  return document.viewable && document.scanState === 'CLEAN' && retained(document);
}

function isCurrentEvidence(document: AdminVerificationDocument) {
  return !document.supersededAt && retained(document);
}

/** Refresh metadata only. Back off during service outages and automatic retries. */
export function identityScanRefreshInterval(kase?: AdminVerificationCase | null): number | false {
  if (!kase) return false;
  const current = kase.documents.filter(isCurrentEvidence);
  if (current.some((document) => document.scanState === 'PENDING')) {
    return kase.scanWorkerEnabled === false ? IDENTITY_RETRY_REFRESH_MS : IDENTITY_SCAN_REFRESH_MS;
  }
  if (current.some((document) => document.scanState === 'SCAN_FAILED')) {
    return IDENTITY_RETRY_REFRESH_MS;
  }
  return kase.submissionQueued ? IDENTITY_SCAN_REFRESH_MS : false;
}

export type IdentityReviewStep =
  | 'start'
  | 'permission'
  | 'selfReview'
  | 'scannerOff'
  | 'scanning'
  | 'scanFailed'
  | 'replace'
  | 'upload'
  | 'queued'
  | 'submit'
  | 'changes'
  | 'review'
  | 'verified'
  | 'restart'
  | 'renew';

/** Explain the next actor from server facts. This never grants an action. */
export function identityReviewStep(review: AdminProviderReview): IdentityReviewStep {
  const kase = review.verification;
  if (kase?.blockedReason === 'SELF_REVIEW') return 'selfReview';
  if (!review.permissions.canViewEvidence || !review.permissions.canDecide) return 'permission';
  if (!kase) return 'start';
  // Retention can remove old evidence without undoing the recorded identity decision.
  if (kase.state === 'VERIFIED') return 'verified';
  if (kase.state === 'REJECTED') return 'restart';
  if (kase.state === 'EXPIRED') return 'renew';
  const current = kase.documents.filter(isCurrentEvidence);
  // The admin checklist's `satisfied` means received, not scan-cleared.
  // Explain readiness only when each required slot also has current CLEAN
  // evidence. This does not offer or authorize any server command.
  const outstanding = kase.requirements.filter(
    (requirement) =>
      !requirement.satisfied ||
      !current.some(
        (document) =>
          document.kind === requirement.kind &&
          document.serviceCategoryId === requirement.serviceCategoryId &&
          document.scanState === 'CLEAN',
      ),
  );
  const blocking = current.filter((document) =>
    outstanding.some(
      (requirement) =>
        requirement.kind === document.kind &&
        requirement.serviceCategoryId === document.serviceCategoryId,
    ),
  );
  // An unrelated optional upload must not hide the submission step when
  // every required slot has cleared evidence.
  if (
    kase.scanWorkerEnabled === false &&
    blocking.some((document) => ['PENDING', 'SCAN_FAILED'].includes(document.scanState))
  )
    return 'scannerOff';
  if (blocking.some((document) => document.scanState === 'PENDING')) return 'scanning';
  if (blocking.some((document) => document.scanState === 'SCAN_FAILED')) return 'scanFailed';
  // A submitted case belongs to the reviewer, including any requests for corrections.
  if (kase.state === 'SUBMITTED' || kase.state === 'IN_REVIEW') return 'review';
  if (blocking.some((document) => ['QUARANTINED', 'REJECTED'].includes(document.scanState))) {
    return 'replace';
  }
  if (kase.submissionQueued && !outstanding.length) return 'queued';
  if (kase.state === 'ACTION_REQUIRED') return 'changes';
  if (outstanding.length) {
    return 'upload';
  }
  return 'submit';
}

export function awaitingIdentityProcessing(step: IdentityReviewStep) {
  return ['scannerOff', 'scanning', 'scanFailed', 'queued'].includes(step);
}

type GuidanceCopy = Record<IdentityReviewStep, string> & {
  title: string;
  otherActions: string;
  reverifyWarning: string;
  refreshScan: string;
  inspected: string;
  decision: string;
  identityDecision: string;
  reviewWithoutDocuments: string;
  noDocumentsRequired: string;
  inspectBeforeApproval: string;
  confirmInspection: string;
  requestSubmission: string;
  requestingSubmission: string;
  submissionRequested: string;
  submissionRequestHint: string;
  submissionRequestRefresh: string;
  verifiedWorkAllowed: string;
  verifiedWorkPending: string;
};

export const IDENTITY_REVIEW_GUIDANCE: Record<'en' | 'ar', GuidanceCopy> = {
  en: {
    title: 'Next step for identity review',
    queued:
      'The file passed the safety check. The provider already requested submission. This page will update once the submission is processed.',
    otherActions: 'Other identity actions',
    reverifyWarning:
      'This ends the current case and requires a new submission. It does not retry the safety check.',
    refreshScan: 'Refresh scan status',
    inspected: 'Preview opened',
    scannerOff:
      'Automatic safety checks are disabled on this server. Ask technical support to enable scanning. Keep the existing upload. Preview and download stay locked until it passes.',
    start:
      'The provider needs to open Identity verification and upload the required documents, then send them for review.',
    permission:
      'Your account cannot complete this identity review. An authorised reviewer must open the documents and record the decision.',
    selfReview:
      'Another authorised reviewer must review this identity. You cannot review your own application.',
    scanning:
      'Wait for the automatic safety check. No new upload is needed. If the status does not change, ask technical support to check the scanner.',
    scanFailed:
      'The automatic safety check could not finish. The system retries this file automatically. If this persists, ask technical support to check the scanner.',
    replace:
      'This upload cannot be opened. The provider needs to replace the blocked document with a valid file and send the documents for review after the safety check completes.',
    upload:
      'The provider needs to complete the required documents shown below. Uploading a profile photo does not supply an identity document.',
    submit:
      'The required documents are complete, but the identity case is still a draft. The provider must choose “Send for review” on the Identity verification page before you can record a decision.',
    changes:
      'The provider must address the requested changes and choose “Send for review” again. Review the new submission once it arrives.',
    review:
      'Inspect the required documents, then confirm the identity or request a correction. The application decision is separate.',
    identityDecision: 'Go to identity review actions',
    reviewWithoutDocuments:
      'Review the case and record the identity decision below. The submitted policy does not require identity documents for this case.',
    noDocumentsRequired: 'No identity documents are required by the submitted case policy.',
    inspectBeforeApproval:
      'Open each current required document and check that it displays correctly before confirming identity verification. A download alone does not confirm that the document was inspected.',
    confirmInspection:
      'I inspected the current required documents and confirmed that they match this provider and are legible.',
    requestSubmission: 'Ask the provider to complete and submit identity verification',
    requestingSubmission: 'Sending request…',
    submissionRequested: 'The provider was asked to complete and submit identity verification.',
    submissionRequestHint:
      'The provider receives a link to complete verification using the existing uploads.',
    submissionRequestRefresh:
      'The request was recorded, but the case could not be refreshed. Refresh the page before taking another action.',
    verified: 'Identity verification is complete.',
    verifiedWorkAllowed: 'The server confirms that this provider can work.',
    verifiedWorkPending:
      'Work access still has separate requirements. Check the application decision below for the current blockers and the next available action.',
    restart:
      'This identity case was rejected. The provider needs to start fresh verification and submit corrected documents. The rejection does not become approval when an old file is viewed.',
    renew:
      'Identity verification requires renewal. The provider needs a fresh submission and an administrative review. Work eligibility is checked again after the decision.',
    decision: 'Go to application decision and work eligibility',
  },
  ar: {
    title: 'الخطوة التالية لمراجعة الهوية',
    queued:
      'اجتاز الملف فحص الأمان. طلب المهني إرساله بالفعل وستتحدّث الصفحة تلقائيًا عند اكتمال الإرسال.',
    otherActions: 'إجراءات أخرى للهوية',
    reverifyWarning:
      'سيُنهي هذا الإجراء الملف الحالي ويتطلّب إرسال ملف جديد. لن يُعيد فحص الوثيقة.',
    refreshScan: 'تحديث حالة الفحص',
    inspected: 'تم فتح المعاينة',
    scannerOff:
      'الفحص الآلي غير مفعّل على هذا الخادم. اطلب من الدعم التقني تفعيل خدمة الفحص. لا حاجة إلى رفع الملف مجددًا. يظل العرض والتنزيل مقفلين حتى يجتاز الملف الفحص.',
    start: 'على المهني فتح توثيق الهوية ورفع الوثائق المطلوبة ثم إرسالها للمراجعة.',
    permission:
      'لا يملك حسابك صلاحية إكمال مراجعة الهوية. يجب أن يفتح الوثائق مراجع مخوّل ويسجّل القرار.',
    selfReview: 'يجب أن يراجع هذه الهوية مراجع مخوّل آخر. لا يمكنك مراجعة طلبك الخاص.',
    scanning:
      'انتظر انتهاء الفحص الآلي دون طلب رفع الملف مجددًا. إذا طال الانتظار، اطلب من الدعم التقني التحقق من خدمة الفحص.',
    scanFailed:
      'تعذّر إكمال الفحص الآلي. يعيد النظام فحص الملف نفسه تلقائيًا. إذا استمرت المشكلة، اطلب من الدعم التقني التحقق من خدمة الفحص.',
    replace:
      'لا يمكن فتح هذا الملف. على المهني استبدال الوثيقة المحجوبة بملف صالح ثم إرسال الوثائق للمراجعة بعد اكتمال فحص الأمان.',
    upload:
      'على المهني استكمال الوثائق المطلوبة الموضّحة أدناه. رفع الصورة الشخصية لا يقدّم وثيقة الهوية.',
    submit:
      'اكتملت الوثائق المطلوبة، لكن ملف توثيق الهوية ما زال مسودة. على المهني اختيار «إرسال للمراجعة» في صفحة توثيق الهوية قبل أن تتمكن من تسجيل القرار.',
    changes:
      'على المهني معالجة التعديلات المطلوبة ثم اختيار «إرسال للمراجعة» مجددًا. راجع الإرسال الجديد عند وصوله.',
    review: 'عاين الوثائق المطلوبة، ثم أكّد الهوية أو اطلب تصحيحًا. لطلب الانضمام قرار مستقل.',
    identityDecision: 'الانتقال إلى إجراءات مراجعة الهوية',
    reviewWithoutDocuments:
      'راجع الملف وسجّل قرار توثيق الهوية أدناه. لا تتطلب السياسة المثبتة عند الإرسال وثائق هوية لهذا الملف.',
    noDocumentsRequired: 'لا تتطلب السياسة المثبتة عند إرسال هذا الملف وثائق هوية.',
    inspectBeforeApproval:
      'افتح كل وثيقة حالية مطلوبة وتأكد من عرضها بشكل صحيح قبل تأكيد توثيق الهوية. تنزيل الملف وحده لا يؤكد فحص الوثيقة.',
    confirmInspection: 'فحصت الوثائق الحالية المطلوبة وتأكدت من مطابقتها لهذا المهني ووضوحها.',
    requestSubmission: 'طلب استكمال توثيق الهوية وإرساله من المهني',
    requestingSubmission: 'جارٍ إرسال الطلب…',
    submissionRequested: 'أُرسل إلى المهني طلب استكمال توثيق الهوية وإرساله للمراجعة.',
    submissionRequestHint: 'سيتلقى المهني رابطًا لاستكمال التوثيق مع الاحتفاظ بالوثائق المرفوعة.',
    submissionRequestRefresh:
      'تم تسجيل الطلب لكن تعذر تحديث ملف الهوية. حدّث الصفحة قبل اتخاذ إجراء آخر.',
    verified: 'اكتمل توثيق الهوية.',
    verifiedWorkAllowed: 'يؤكد النظام أن المهني يستطيع العمل.',
    verifiedWorkPending:
      'ما زالت لصلاحية العمل متطلبات مستقلة. راجع قسم قرار الطلب أدناه لمعرفة الموانع الحالية والإجراء المتاح التالي.',
    restart:
      'رُفض ملف توثيق الهوية هذا. على المهني بدء توثيق جديد وإرسال وثائق مصحّحة. فتح ملف قديم لا يحوّل الرفض إلى موافقة.',
    renew:
      'يتطلب توثيق الهوية التجديد. على المهني إرسال الوثائق مجددًا لتراجعها الإدارة. تُفحص أهلية العمل مجددًا بعد القرار.',
    decision: 'الانتقال إلى قرار الطلب وأهلية العمل',
  },
};
