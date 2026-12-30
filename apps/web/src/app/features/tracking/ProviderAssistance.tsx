import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import { CircleHelp } from 'lucide-react';
import type { TrackingStep } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { getChoice, observeChoice } from '../../../lib/tracking/consent';
import { observeFriction } from '../../../lib/tracking/friction';
import { feedback } from '../../../lib/tracking/registration';

const stages = {
  account: [
    'signup_started',
    'أدخل اسمك كما يظهر في الهوية. إذا طُلب رقم واتساب، اختر مفتاح الدولة أولاً.',
    'Use your name as it appears on your ID. Choose the calling code first if a WhatsApp number is required.',
  ],
  credentials: [
    'contact_entered',
    'راجع وسيلة التواصل واستخدم كلمة مرور من 12 حرفاً على الأقل واقرأ شروط التسجيل.',
    'Check your contact, use at least 12 characters for the password and review the signup terms.',
  ],
  otp: [
    'otp_verified',
    'استخدم أحدث رمز وصلك. انتظر انتهاء العدّ قبل طلب رمز جديد. لا تشاركه مع أحد.',
    'Use the newest code. Wait for the countdown before requesting another one. Never share it.',
  ],
  basics: [
    'documents_uploaded',
    'أكمل البيانات الأساسية ثم ارفع صورة واضحة لكامل الوثيقة المطلوبة.',
    'Complete the basic details, then upload a clear image of the whole required document.',
  ],
  services: [
    'category_selected',
    'اختر فئة العمل ثم التخصصات التي تقدمها فعلياً.',
    'Choose the trade, then the specific services you offer.',
  ],
  experience: [
    'category_selected',
    'حدّد سنوات الخبرة ومعدات العمل ووسيلة التنقّل.',
    'Add your years of experience, equipment and means of transport.',
  ],
  area: [
    'service_area_set',
    'حدّد المدينة وثبّت موقعك على الخريطة واضبط المسافة التي يمكنك قطعها.',
    'Choose your city, place the map pin and set how far you can travel.',
  ],
  hours: [
    'service_area_set',
    'حدّد أيام عملك ثم أضف أوقات البداية والنهاية دون تداخل.',
    'Choose working days and add start and end times without overlapping shifts.',
  ],
  profile: [
    'service_area_set',
    'اكتب نبذة عن مهاراتك دون إضافة معلومات اتصال.',
    'Describe your skills without including contact details.',
  ],
  portfolio: [
    'service_area_set',
    'أضف صوراً واضحة لأعمالك بعد الحصول على موافقة أصحابها.',
    'Add clear photos of your work with the owners’ permission.',
  ],
  review: [
    'service_area_set',
    'راجع قائمة النواقص وانتقل لكل مهمة مطلوبة قبل الإرسال.',
    'Review missing requirements and open each unfinished task before submitting.',
  ],
  terms: [
    'service_area_set',
    'اقرأ الشروط وأكّد الموافقة قبل إرسال طلبك للمراجعة.',
    'Review and accept the terms before submitting your application.',
  ],
  hub: [
    'category_selected',
    'افتح أول مهمة غير مكتملة. يمكنك العودة لمتابعة ما حفظته.',
    'Open the first unfinished task. You can return to continue saved work.',
  ],
} as const satisfies Record<string, readonly [TrackingStep, string, string]>;

export function ProviderAssistance({
  stage,
  number,
  authenticated = false,
  compact = false,
}: {
  stage: keyof typeof stages;
  number: number;
  authenticated?: boolean;
  compact?: boolean;
}) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const modal = useRef<HTMLDialogElement>(null);
  const consent = useSyncExternalStore(observeChoice, getChoice);
  const [step, arGuide, enGuide] = stages[stage];
  const label = ar ? 'تحتاج مساعدة في التسجيل؟' : 'Need help registering?';
  const support = import.meta.env.VITE_TRACKING_SUPPORT_WHATSAPP?.trim();
  const request = ar
    ? 'أحتاج مساعدة في تسجيل المهني، الخطوة ' + number
    : 'I need help with professional registration, step ' + number;
  useEffect(() => {
    if (!consent.analytics) return;
    return observeFriction(step, stage, () => {
      window.dispatchEvent(new CustomEvent('bm:survey', { detail: step }));
    });
  }, [consent, step, stage]);
  return (
    <>
      <button
        aria-label={label}
        title={compact ? label : undefined}
        className={
          compact
            ? 'flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-xs font-semibold text-pv-muted hover:bg-pv-surface-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600'
            : 'inline-flex min-h-11 items-center gap-2 self-start rounded-xl px-2 text-sm font-bold text-indigo-800 hover:bg-indigo-50 dark:text-indigo-200 dark:hover:bg-indigo-950'
        }
        type="button"
        onClick={() => {
          modal.current?.showModal();
          if (consent.analytics) void feedback(step);
        }}
      >
        <CircleHelp size={compact ? 16 : 18} strokeWidth={compact ? 1.5 : 2} aria-hidden />
        {compact ? <span className="hidden sm:inline">{ar ? 'مساعدة' : 'Help'}</span> : label}
      </button>
      <dialog
        dir={dir}
        ref={modal}
        aria-label={label}
        className="m-auto w-[min(92vw,26rem)] rounded-3xl bg-white p-6 text-start text-slate-950 shadow-xl backdrop:bg-slate-950/60 dark:bg-slate-800 dark:text-slate-50"
      >
        <span className="text-sm font-bold text-indigo-800 dark:text-indigo-200">
          {ar ? 'الخطوة ' : 'Step '}
          {number}
        </span>
        <h2 className="my-2 text-xl font-bold">{label}</h2>
        <p className="mb-4 text-base leading-7">{ar ? arGuide : enGuide}</p>
        <div className="flex flex-col gap-2">
          {support && /^[1-9]\d{6,14}$/u.test(support) && (
            <a
              className="rounded-xl bg-emerald-800 p-3 text-center font-semibold text-white"
              href={'https://wa.me/' + support + '?text=' + encodeURIComponent(request)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {ar ? 'فتح واتساب' : 'Open WhatsApp'}
            </a>
          )}
          <Link
            className="rounded-xl bg-indigo-700 p-3 text-center font-semibold text-white"
            to={authenticated ? '/provider/support?registrationStep=' + number : '/legal/contact'}
          >
            {authenticated
              ? ar
                ? 'فتح تذكرة دعم'
                : 'Open a support ticket'
              : ar
                ? 'تواصل مع الدعم'
                : 'Contact support'}
          </Link>
          {consent.analytics && (
            <button
              className="min-h-11 font-medium underline"
              type="button"
              onClick={() => {
                modal.current?.close();
                window.dispatchEvent(new CustomEvent('bm:survey', { detail: step }));
              }}
            >
              {ar ? 'أخبرنا بما أعاقك' : 'Report a signup issue'}
            </button>
          )}
          <button
            type="button"
            className="min-h-11 font-semibold"
            onClick={() => modal.current?.close()}
          >
            {ar ? 'متابعة التسجيل' : 'Continue registration'}
          </button>
        </div>
      </dialog>
    </>
  );
}
