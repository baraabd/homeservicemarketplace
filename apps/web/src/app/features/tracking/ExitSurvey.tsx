import { useEffect, useRef, useState } from 'react';
import {
  TRACKING_PROVIDER_STEPS,
  type TrackingReason,
  type TrackingStep,
} from '@homeservicemarketplace/contracts';
import { feedback } from '../../../lib/tracking/registration';
import { useLang } from '../../i18n/LanguageContext';

const reasons = {
  did_not_understand_steps: [
    'لم أفهم خطوات التسجيل أو متطلباته',
    'The steps or requirements were unclear',
  ],
  otp_problem: ['واجهت مشكلة في رمز التحقق', 'I had trouble with the verification code'],
  document_upload_issue: [
    'صَعُب عليّ تجهيز المستندات أو رفعها',
    'Preparing or uploading documents was difficult',
  ],
  technical_error: ['حدث خطأ تقني', 'There was a technical issue'],
  will_complete_later: ['سأكمل التسجيل لاحقاً', 'I will finish later'],
} satisfies Record<TrackingReason, [string, string]>;

export default function ExitSurvey() {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const modal = useRef<HTMLDialogElement>(null);
  const step = useRef<TrackingStep>('signup_started');
  const [state, setState] = useState<'ready' | 'sending' | 'failed'>('ready');
  const title = ar ? 'ما الذي أعاق إكمال تسجيلك؟' : 'What stopped you from registering?';
  useEffect(() => {
    const show = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail;
      const valid = TRACKING_PROVIDER_STEPS.find((item) => item === value);
      if (
        !valid ||
        valid === 'signup_completed' ||
        document.hidden ||
        document.querySelector('dialog[open]')
      )
        return;
      step.current = valid;
      setState('ready');
      modal.current?.showModal();
    };
    window.addEventListener('bm:survey', show);
    return () => window.removeEventListener('bm:survey', show);
  }, []);
  return (
    <dialog
      ref={modal}
      dir={dir}
      aria-label={title}
      className="m-auto max-h-[88svh] w-[min(92vw,28rem)] overflow-y-auto rounded-3xl bg-white p-5 text-start text-slate-950 shadow-xl backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-white"
    >
      <h2 className="mb-4 text-lg font-bold">{title}</h2>
      <div className="flex flex-col gap-2">
        {(Object.keys(reasons) as TrackingReason[]).map((reason) => (
          <button
            type="button"
            key={reason}
            disabled={state === 'sending'}
            className="min-h-11 rounded-xl border border-slate-400 p-3 text-start font-medium hover:border-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950"
            onClick={async () => {
              setState('sending');
              if (await feedback(step.current, reason)) modal.current?.close();
              else setState('failed');
            }}
          >
            {reasons[reason][ar ? 0 : 1]}
          </button>
        ))}
        {state === 'failed' && (
          <p role="alert">
            {ar
              ? 'تعذّر حفظ الإجابة. يمكنك المحاولة مجدداً.'
              : 'We could not save your response. Please try again.'}
          </p>
        )}
        <button
          className="min-h-11 font-semibold"
          type="button"
          onClick={() => modal.current?.close()}
        >
          {ar ? 'تخطّي' : 'Skip'}
        </button>
      </div>
    </dialog>
  );
}
