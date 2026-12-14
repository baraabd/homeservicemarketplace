import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ArrowRight, ImageOff } from 'lucide-react';
import type {
  DeferredOnboardingData,
  DeferredOnboardingTask,
  ProviderOnboardingDeferral,
} from '@homeservicemarketplace/contracts';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import {
  deferOnboardingFailure,
  type OnboardingTechnicalFailure,
} from '../../../../lib/provider/provider-onboarding-recovery-api';
import { useOnboardingDraft } from '../../../hooks/provider/useProviderOnboarding';
import { ProviderButton } from '../../provider-ui';
import { useOnboardingAutosave } from '../autosave/ProviderOnboardingAutosaveProvider';

const COPY = {
  ar: {
    title: 'يمكنك المتابعة وإكمال هذه الخطوة لاحقًا',
    photo:
      'تعذّر حفظ الصورة. لا تقلق، يمكنك إكمال طلبك الآن وإضافة الصورة لاحقًا من ملفك. نرسل بلاغًا تقنيًا تلقائيًا دون إرفاق صورتك.',
    text: 'سنحتفظ بهذه القيم في مسودة مؤجلة ونرسل تنبيهًا عاجلًا للفريق التقني. ستحتاج إلى إكمال حفظ هذه الخطوة قبل اعتماد ملفك.',
    action: 'المتابعة وإكمال الخطوة لاحقًا',
    busy: 'جارٍ حفظ التذكير…',
    failed: 'تعذّر تسجيل المتابعة الآن. بياناتك لم تُحذف. احتفظ بالصفحة وأعد المحاولة.',
    skipPhoto: 'المتابعة دون حفظ تذكير بالصورة',
    photoReminder: 'تذكير بإضافة صور أعمالك',
    photoReminderBody:
      'صور الأعمال اختيارية. يمكنك متابعة طلبك الآن وإضافتها من ملفك الشخصي لاحقًا.',
    pending: 'خطوات مطلوب إكمالها لاحقًا',
    pendingBody:
      'سُجلت هذه الخطوات بسبب عطل تقني وأُرسل تنبيه عاجل للفريق. يمكنك إرسال طلب الانضمام للمراجعة؛ المتطلبات المؤجلة لا تُعد مكتملة.',
    readOnly: 'لإكمال البيانات، اسحب الطلب مؤقتًا من صفحة حالة الطلب ثم أعد إرساله بعد الحفظ.',
    open: 'إكمال الآن',
    names: {
      PORTFOLIO: 'صور الأعمال — أعد اختيار الصورة ورفعها',
      WORKING_HOURS: 'ساعات العمل — القيم محفوظة كمسودة غير مطبّقة',
      PUBLIC_PROFILE: 'الملف العام — القيم محفوظة كمسودة غير مطبّقة',
    },
    retryDraft: 'إعادة محاولة حفظ المسودة المؤجلة',
  },
  en: {
    title: 'Continue and complete this step later',
    photo:
      'The photo was not saved. You can finish your application and add the photo later from your profile. We automatically report the issue without sharing your photo.',
    text: 'We will keep these values in a deferred draft and alert the technical team urgently. Complete this step before your profile is approved.',
    action: 'Continue and complete later',
    busy: 'Saving reminder…',
    failed:
      'We could not record the follow-up yet. Your values have not been deleted. Keep this page open and retry.',
    skipPhoto: 'Continue without a photo reminder',
    photoReminder: 'Remember to add your work photos',
    photoReminderBody:
      'Work photos are optional. You can continue your application and add them from your profile later.',
    pending: 'Steps to complete later',
    pendingBody:
      'These steps were deferred after a technical failure and the team was alerted urgently. You can submit your application for review; deferred requirements remain incomplete.',
    readOnly:
      'To complete the values, withdraw the application temporarily from its status page and resubmit after saving.',
    open: 'Complete now',
    names: {
      PORTFOLIO: 'Work photos — choose and upload the photo again',
      WORKING_HOURS: 'Working hours — retained as an unapplied draft',
      PUBLIC_PROFILE: 'Public profile — retained as an unapplied draft',
    },
    retryDraft: 'Retry saving the deferred draft',
  },
} as const;

export function TechnicalStepRecovery({
  taskId,
  failure,
  photoError,
  pendingData,
  lang,
  onDeferred,
}: {
  taskId: DeferredOnboardingTask;
  failure: OnboardingTechnicalFailure | null;
  photoError?: string;
  pendingData?: DeferredOnboardingData;
  lang: 'ar' | 'en';
  onDeferred: () => void;
}) {
  const draft = useOnboardingDraft();
  const qc = useQueryClient();
  const { runRecoveryCommand } = useOnboardingAutosave();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!failure || !draft.data?.editable) return null;
  const copy = COPY[lang];
  const Icon = lang === 'ar' ? ArrowLeft : ArrowRight;
  const continueLater = async () => {
    if (inFlight.current || !draft.data) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await runRecoveryCommand(async (version) => {
        const result = await deferOnboardingFailure({ taskId, failure, pendingData, version });
        qc.setQueryData(providerQueryKeys.onboarding.draft(), result);
        void qc.invalidateQueries({ queryKey: providerQueryKeys.onboarding.hub() });
        void qc.invalidateQueries({ queryKey: providerQueryKeys.onboarding.review('ar') });
        void qc.invalidateQueries({ queryKey: providerQueryKeys.onboarding.review('en') });
        onDeferred();
      });
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <section
      className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4"
      data-testid={`technical-recovery-${taskId}`}
      aria-busy={busy}
    >
      <div role="status" className="space-y-2 text-sm text-amber-950">
        <h2 className="flex items-start gap-2 font-bold leading-6">
          {photoError ? (
            <>
              <ImageOff className="mt-1 shrink-0" size={16} aria-hidden="true" />
              <span data-testid="portfolio-error">{photoError}</span>
            </>
          ) : (
            copy.title
          )}
        </h2>
        <p className="leading-6">
          {taskId === 'PORTFOLIO' ? (photoError ? copy.photo : copy.photoReminderBody) : copy.text}
        </p>
      </div>
      <ProviderButton
        tone="secondary"
        shape="onboarding"
        size="block"
        disabled={busy}
        onClick={() => void continueLater()}
      >
        {busy ? copy.busy : copy.action}
        <Icon size={16} aria-hidden="true" />
      </ProviderButton>
      {failed ? (
        <>
          <p role="alert" className="text-sm text-red-700">
            {copy.failed}
          </p>
          {taskId === 'PORTFOLIO' ? (
            <ProviderButton shape="onboarding" size="block" tone="secondary" onClick={onDeferred}>
              {copy.skipPhoto}
            </ProviderButton>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export function DeferredStepsNotice({
  steps,
  lang,
  onOpen,
  editable = true,
}: {
  steps?: ProviderOnboardingDeferral[];
  lang: 'ar' | 'en';
  onOpen?: (taskId: string) => void;
  editable?: boolean;
}) {
  if (!steps?.length) return null;
  const photosOnly = steps.every((step) => step.taskId === 'PORTFOLIO');
  const copy = COPY[lang];
  return (
    <section
      role="status"
      className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-950"
      data-testid="onboarding-deferred-steps"
    >
      <h2 className="flex items-center gap-2 font-bold">
        <AlertTriangle size={18} aria-hidden="true" />
        {photosOnly ? copy.photoReminder : copy.pending}
      </h2>
      <div className="space-y-2 leading-6">
        <p>{photosOnly ? copy.photoReminderBody : copy.pendingBody}</p>
        <ul className="space-y-2">
          {steps.map((step) => (
            <li key={step.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{copy.names[step.taskId]}</span>
              {onOpen && editable ? (
                <ProviderButton
                  tone="secondary"
                  shape="onboarding"
                  onClick={() =>
                    onOpen(
                      step.taskId === 'PUBLIC_PROFILE'
                        ? 'PORTFOLIO'
                        : step.taskId === 'PORTFOLIO'
                          ? 'PORTFOLIO#portfolio'
                          : step.taskId,
                    )
                  }
                >
                  {copy.open}
                </ProviderButton>
              ) : null}
            </li>
          ))}
        </ul>
        {!editable && !photosOnly ? <p>{copy.readOnly}</p> : null}
      </div>
    </section>
  );
}

/** Restoring a retained draft is an explicit write. Do not silently overwrite
 * new local edits when returning to a deferred step. */
export function RetryDeferredDraft({
  step,
  lang,
}: {
  step: ProviderOnboardingDeferral;
  lang: 'ar' | 'en';
}) {
  const { save, flushAll, hasPendingWork } = useOnboardingAutosave();
  const [busy, setBusy] = useState(false);
  if (!step.pendingData || step.taskId === 'PORTFOLIO') return null;
  const retry = async () => {
    if (hasPendingWork || busy || !step.pendingData) return;
    setBusy(true);
    save(step.taskId === 'WORKING_HOURS' ? 'AVAILABILITY' : 'PROFILE', step.pendingData);
    try {
      await flushAll({ retryRejected: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <ProviderButton
      tone="secondary"
      shape="onboarding"
      size="block"
      disabled={hasPendingWork || busy}
      onClick={() => void retry()}
      data-testid="retry-deferred-draft"
    >
      {COPY[lang].retryDraft}
    </ProviderButton>
  );
}
