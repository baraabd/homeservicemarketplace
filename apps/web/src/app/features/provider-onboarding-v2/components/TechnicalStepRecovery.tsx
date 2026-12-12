import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ArrowRight } from 'lucide-react';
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
      'لم تُحفظ الصورة. سنسجل تنبيهًا عاجلًا للفريق التقني وتذكيرًا لك بإعادة اختيار الصورة ورفعها لاحقًا. بياناتك المحفوظة تبقى كما هي.',
    text: 'سنحتفظ بهذه القيم في مسودة مؤجلة ونرسل تنبيهًا عاجلًا للفريق التقني. ستحتاج إلى إكمال حفظ هذه الخطوة قبل اعتماد ملفك.',
    action: 'المتابعة وإكمال الخطوة لاحقًا',
    busy: 'جارٍ حفظ التذكير…',
    failed: 'تعذّر تسجيل المتابعة الآن. بياناتك لم تُحذف. احتفظ بالصفحة وأعد المحاولة.',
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
      'The photo was not saved. We will alert the technical team urgently and keep a reminder to choose and upload it again later. Your saved profile details remain available.',
    text: 'We will keep these values in a deferred draft and alert the technical team urgently. Complete this step before your profile is approved.',
    action: 'Continue and complete later',
    busy: 'Saving reminder…',
    failed:
      'We could not record the follow-up yet. Your values have not been deleted. Keep this page open and retry.',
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
  pendingData,
  lang,
  onDeferred,
}: {
  taskId: DeferredOnboardingTask;
  failure: OnboardingTechnicalFailure | null;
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
      <h2 className="text-sm font-bold text-amber-950">{copy.title}</h2>
      <p className="text-sm leading-6 text-amber-950">
        {taskId === 'PORTFOLIO' ? copy.photo : copy.text}
      </p>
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
        <p role="alert" className="text-sm text-red-700">
          {copy.failed}
        </p>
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
  const copy = COPY[lang];
  return (
    <section
      role="status"
      className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-950"
      data-testid="onboarding-deferred-steps"
    >
      <h2 className="flex items-center gap-2 font-bold">
        <AlertTriangle size={18} aria-hidden="true" />
        {copy.pending}
      </h2>
      <div className="space-y-2 leading-6">
        <p>{copy.pendingBody}</p>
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
        {!editable ? <p>{copy.readOnly}</p> : null}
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
