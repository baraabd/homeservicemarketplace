import { useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useLang } from '../../i18n/LanguageContext';
import {
  ESSENTIAL_ONLY,
  getChoice,
  observeChoice,
  privacySignal,
  saveChoice,
} from '../../../lib/tracking/consent';

export function PrivacyChoices() {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const current = useSyncExternalStore(observeChoice, getChoice);
  const modal = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(current);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) modal.current?.showModal();
  }, [open]);
  const blocked = privacySignal();
  const label = ar ? 'خيارات الخصوصية' : 'Privacy choices';
  const options = [
    [
      'analytics',
      ar ? 'تحليل الزيارات والتسجيل' : 'Visit and signup analytics',
      ar
        ? 'نحفظ معرّفاً على هذا الجهاز ونقيس الصفحات ووقت التفاعل ومصدر الزيارة وأخطاء التسجيل. نربط الرحلة بحسابك عند الدخول ونحفظ وسيلة التواصل بشكل مقنّع عند إرسالها.'
        : 'Store an ID on this device to measure pages, active time, referrals and signup issues. Submitted contacts are masked and visits are linked to your account when you sign in.',
    ],
    [
      'marketing',
      ar ? 'قياس الحملات الإعلانية' : 'Ad attribution',
      ar
        ? 'السماح بمعرّفات النقرات ومشاركة نتائج التحويل مع شركاء الإعلانات.'
        : 'Allow click IDs and conversion reporting to advertising partners.',
    ],
    [
      'recovery',
      ar ? 'تذكيري بإكمال التسجيل' : 'Signup reminders',
      ar
        ? 'السماح بحفظ وسيلة التواصل مشفّرة لإرسال تذكير بالبريد أو واتساب إذا توقفت عن التسجيل.'
        : 'Allow encrypted storage of your contact for email or WhatsApp follow-up if your registration stops.',
    ],
  ] as const;
  const button =
    'min-h-11 rounded-xl border border-slate-400 px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2';
  return (
    <>
      <button
        type="button"
        className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium underline underline-offset-4"
        onClick={() => {
          setDraft(current);
          setOpen(true);
        }}
      >
        <ShieldCheck size={17} aria-hidden />
        {label}
      </button>
      {open && (
        <dialog
          onClose={() => setOpen(false)}
          ref={modal}
          dir={dir}
          aria-label={label}
          className="m-auto w-[min(92vw,30rem)] max-h-[88svh] overflow-y-auto rounded-3xl bg-white p-5 text-start text-slate-900 shadow-xl backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-slate-50"
        >
          <h2 className="text-xl font-bold">{label}</h2>
          <p className="my-3 text-sm">
            {blocked
              ? ar
                ? 'أوقف متصفحك التتبع.'
                : 'Your browser has disabled tracking.'
              : ar
                ? 'كل الخيارات اختيارية. يمكنك سحب موافقتك من هذه النافذة في أي وقت.'
                : 'All choices are optional. You can withdraw consent here at any time.'}
          </p>
          {options.map(([key, title, detail]) => (
            <label
              key={key}
              className="flex items-start gap-3 border-t border-slate-200 py-3 dark:border-slate-700"
            >
              <input
                type="checkbox"
                className="mt-1 size-5 shrink-0 accent-blue-700"
                checked={draft[key]}
                disabled={blocked || (!draft.analytics && key !== 'analytics')}
                onChange={(event) =>
                  setDraft(
                    key === 'analytics' && !event.target.checked
                      ? ESSENTIAL_ONLY
                      : { ...draft, [key]: event.target.checked },
                  )
                }
              />
              <span>
                <strong className="block text-base">{title}</strong>
                <span className="block text-sm leading-6">{detail}</span>
              </span>
            </label>
          ))}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className={button}
              type="button"
              onClick={() => {
                saveChoice(ESSENTIAL_ONLY);
                modal.current?.close();
              }}
            >
              {ar ? 'الضروري فقط' : 'Essential only'}
            </button>
            <button
              className={button}
              type="button"
              onClick={() => {
                saveChoice(draft);
                modal.current?.close();
              }}
            >
              {ar ? 'حفظ الخيارات' : 'Save choices'}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
