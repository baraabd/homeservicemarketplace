import { ArrowRight, Clock, IdCard, LockKeyhole } from 'lucide-react';
import { ProviderButton } from '../../features/provider-ui';

interface Props {
  lang: 'ar' | 'en';
  pending: boolean;
  onOpen: () => void;
}

const copy = {
  ar: {
    heading: 'تجديد الهوية',
    required: 'نحتاج إلى هوية سارية',
    pending: 'وثائقك قيد المراجعة',
    received: 'استلمت الإدارة وثائقك الجديدة. يمكنك متابعة القرار هنا دون إعادة الإرسال.',
    steps: [
      'جهّز صورة واضحة للوثيقة السارية تظهر فيها كل الحواف.',
      'ارفع الصورة وانتظر اكتمال فحصها.',
      'اضغط على «إرسال للمراجعة» لإبلاغ الإدارة.',
    ],
    renew: 'تجديد توثيق الهوية',
    track: 'متابعة المراجعة',
    restriction: 'العمل معلّق حاليًا. اعتماد الهوية لا يرفع التعليق تلقائيًا.',
  },
  en: {
    heading: 'Identity renewal',
    required: 'We need a valid ID',
    pending: 'Your documents are in review',
    received:
      'The review team received your new documents. Track the decision here without sending them again.',
    steps: [
      'Prepare a clear image of your valid ID with all edges visible.',
      'Upload the image and wait for the scan to finish.',
      'Select “Send for review” to notify the review team.',
    ],
    renew: 'Renew identity verification',
    track: 'Track review',
    restriction: 'Work is paused. Identity approval does not automatically lift the suspension.',
  },
};

export default function ProviderRenewalNotice({ lang, pending, onOpen }: Props) {
  const t = copy[lang];
  const Icon = pending ? Clock : IdCard;

  return (
    <main
      aria-labelledby="renewal-title"
      className="mb-4 w-full max-w-sm overflow-hidden rounded-3xl border border-pv-border bg-pv-surface text-pv-text shadow-sm"
    >
      <div className="flex items-center gap-3 border-b border-pv-border bg-pv-accent-subtle px-5 py-5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-pv-surface text-pv-accent-hover">
          <Icon aria-hidden="true" size={26} />
        </span>
        <div>
          <p className="mb-1 text-xs font-bold text-pv-accent-hover">{t.heading}</p>
          <h1 id="renewal-title" className="text-xl font-extrabold leading-snug">
            {pending ? t.pending : t.required}
          </h1>
        </div>
      </div>
      <div className="space-y-5 p-5 text-sm leading-6">
        {pending ? (
          <p role="status">{t.received}</p>
        ) : (
          <ol className="space-y-3">
            {t.steps.map((step, index) => (
              <li key={step} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-pv-accent-subtle text-xs font-bold text-pv-accent-hover"
                >
                  {(index + 1).toLocaleString(lang)}
                </span>
                {step}
              </li>
            ))}
          </ol>
        )}
        <ProviderButton
          shape="onboarding"
          size="block"
          data-testid="provider-status-verification"
          onClick={onOpen}
        >
          {pending ? t.track : t.renew}
          <ArrowRight aria-hidden="true" className="rtl:rotate-180" size={18} />
        </ProviderButton>
        <p className="flex items-start gap-2 text-xs leading-5 text-pv-muted">
          <LockKeyhole className="mt-0.5 shrink-0" size={15} aria-hidden="true" />
          {t.restriction}
        </p>
      </div>
    </main>
  );
}
