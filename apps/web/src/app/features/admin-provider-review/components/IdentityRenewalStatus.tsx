import type { AdminVerificationCase } from '@homeservicemarketplace/contracts';
import { BadgeCheck, Clock3, FileSearch, FileWarning, ScanLine } from 'lucide-react';
import { UI } from '../../admin-verification/copy/verification-copy';
import type { ReviewLanguage } from '../copy';
import { formatReviewDate } from '../format-review-date';
import { isIdentityRenewal, pendingSubmissionStep } from '../identity-review-guidance';

const COPY = {
  en: {
    requested: 'Renewal requested. Waiting for the provider to send new documents.',
    expired: 'Verification expired. No new submission yet.',
    historical: 'This case is closed. Check the provider profile for the latest submission.',
    upload: 'The provider started a renewal and still needs to upload documents.',
    scanning: 'New upload received. The safety check is in progress.',
    replace: 'The provider needs to replace a blocked upload.',
    scanFailed: 'The safety check failed. The document remains locked.',
    changes: 'Waiting for the provider to submit corrections.',
    submit: 'Documents uploaded. Waiting for the provider to send them for review.',
    submitted: 'The provider submitted new documents for review.',
    submittedScan: 'Renewal submitted. A required document is awaiting its safety check.',
    noDocuments: 'The provider submitted a renewal for review.',
    draft: 'Waiting for the provider to submit the renewal.',
    verified: 'Identity renewal approved.',
    rejected: 'Identity renewal rejected.',
    open: 'View identity details',
    inspect: 'Review new documents',
  },
  ar: {
    requested: 'طُلب التجديد. بانتظار إرسال وثائق جديدة من المهني.',
    expired: 'انتهت صلاحية التوثيق ولم يُرسل المهني طلبًا جديدًا بعد.',
    historical: 'هذا الملف مغلق. راجع ملف المهني للاطلاع على أحدث طلب.',
    upload: 'بدأ المهني التجديد ولم يُكمل رفع الوثائق بعد.',
    scanning: 'وصل ملف جديد ويجري فحص أمانه.',
    replace: 'بانتظار استبدال المهني للملف المحجوب.',
    scanFailed: 'تعذّر فحص الأمان. لا تزال الوثيقة محجوبة.',
    changes: 'بانتظار إرسال التصحيحات من المهني.',
    submit: 'اكتمل الرفع. بانتظار إرسال المهني للوثائق للمراجعة.',
    submitted: 'أرسل المهني وثائق جديدة للمراجعة.',
    submittedScan: 'وصل طلب التجديد. إحدى الوثائق المطلوبة بانتظار فحص الأمان.',
    noDocuments: 'أرسل المهني طلب التجديد للمراجعة.',
    draft: 'بانتظار إرسال المهني طلب التجديد.',
    verified: 'اعتُمد تجديد توثيق الهوية.',
    rejected: 'رُفض طلب تجديد توثيق الهوية.',
    open: 'عرض تفاصيل الهوية',
    inspect: 'مراجعة الوثائق الجديدة',
  },
};

/** The dossier shows the latest case. A case opened from history may already have a successor. */
function renewalStage(kase: AdminVerificationCase, latest: boolean) {
  const hasDocuments = kase.documents.some((doc) => !doc.supersededAt);
  switch (kase.state) {
    case 'EXPIRED':
      if (!latest) return 'historical';
      return kase.decisions.some((decision) => decision.outcome === 'REVERIFY_REQUIRED')
        ? 'requested'
        : 'expired';
    case 'VERIFIED':
      return 'verified';
    case 'REJECTED':
      return 'rejected';
    case 'SUBMITTED':
    case 'IN_REVIEW':
      if (!hasDocuments) return 'noDocuments';
      return pendingSubmissionStep(kase) === 'scanning' ? 'submittedScan' : 'submitted';
    default:
      if (!hasDocuments && !kase.requirements.length && kase.state === 'DRAFT') return 'draft';
      return pendingSubmissionStep(kase);
  }
}

export function IdentityRenewalStatus({
  kase,
  lang,
  onShowIdentity,
}: {
  kase: AdminVerificationCase | null;
  lang: ReviewLanguage;
  onShowIdentity?: () => void;
}) {
  if (!kase || !isIdentityRenewal(kase)) return null;
  const t = COPY[lang];
  const stage = renewalStage(kase, !!onShowIdentity);
  const review = stage === 'submitted';
  const date =
    kase.state === 'SUBMITTED' || kase.state === 'IN_REVIEW' ? kase.submittedAt : kase.decidedAt;
  const error = stage === 'rejected' || stage === 'replace' || stage === 'scanFailed';
  const Icon = review
    ? FileSearch
    : stage === 'verified'
      ? BadgeCheck
      : error
        ? FileWarning
        : stage === 'scanning'
          ? ScanLine
          : Clock3;
  const tone = review ? 'info' : stage === 'verified' ? 'success' : error ? 'danger' : 'warning';
  return (
    <div className={`ar-subheader ar-renewal ar-banner-${tone}`} data-testid="identity-renewal">
      <div className="ar-renewal-message" role="status" aria-atomic="true">
        <Icon size={22} aria-hidden />
        <div>
          <strong>{UI[lang].renewal}</strong>
          <p>{t[stage]}</p>
          {date && (
            <time dateTime={date}>
              <bdi>{formatReviewDate(date, lang, '')}</bdi>
            </time>
          )}
        </div>
      </div>
      {onShowIdentity && (
        <button type="button" className="ar-button" onClick={onShowIdentity}>
          {review && kase.availableActions.length ? t.inspect : t.open}
        </button>
      )}
    </div>
  );
}
