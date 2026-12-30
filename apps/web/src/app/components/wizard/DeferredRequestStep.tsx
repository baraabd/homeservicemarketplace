import {
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type Attributes,
  type PropsWithRef,
} from 'react';
import { ChevronLeft, Loader2, MapPin, ShieldCheck } from 'lucide-react';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useLang } from '../../i18n/LanguageContext';
import { Button } from '../ds/Button';

type Surface = { kind: 'map' } | { kind: 'verification' | 'signup'; onBack: () => void };

function StepFeedback({
  surface,
  retry,
  failed = false,
}: {
  surface: Surface;
  retry: () => void;
  failed?: boolean;
}) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (failed) return;
    const timeout = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timeout);
  }, [failed]);

  const map = surface.kind === 'map';
  const title = map
    ? ar
      ? 'خريطة الموقع'
      : 'Location map'
    : surface.kind === 'signup'
      ? ar
        ? 'إنشاء حساب'
        : 'Create an account'
      : ar
        ? 'التحقّق من الحساب'
        : 'Account verification';
  const message = failed
    ? ar
      ? 'تعذّر التحميل. تحقّق من اتصالك وحاول مجددًا.'
      : 'Unable to load. Check your connection and try again.'
    : slow
      ? ar
        ? 'يستغرق التحميل وقتًا أطول من المعتاد.'
        : 'Loading is taking longer than usual.'
      : ar
        ? 'جارٍ التحميل…'
        : 'Loading…';
  return (
    <section
      dir={dir}
      className={
        map
          ? 'flex h-[250px] flex-col items-center justify-center gap-2 rounded-2xl bg-slate-100 px-4 pt-14 text-center text-slate-900'
          : 'mt-auto w-full max-h-full space-y-3 overflow-y-auto overscroll-contain rounded-t-3xl bg-white px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-slate-950 shadow-xl'
      }
    >
      {surface.kind !== 'map' && (
        <button
          type="button"
          className="flex min-h-11 items-center gap-1 text-sm font-bold text-slate-700"
          onClick={surface.onBack}
        >
          <ChevronLeft size={18} className="rtl:rotate-180" aria-hidden />
          {surface.kind === 'signup'
            ? ar
              ? 'العودة لتسجيل الدخول'
              : 'Back to sign in'
            : ar
              ? 'العودة للطلب'
              : 'Back to request'}
        </button>
      )}
      <h2 className="flex items-center gap-2 font-bold">
        {map ? (
          <MapPin size={18} aria-hidden />
        ) : (
          <ShieldCheck className="text-amber-700" aria-hidden />
        )}
        {title}
      </h2>
      <p
        className="flex items-center gap-2 text-sm text-slate-700"
        role={failed ? 'alert' : 'status'}
      >
        {!failed && <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />}
        {message}
      </p>
      {!map && (
        <p className="text-sm leading-6 text-slate-600">
          {ar
            ? 'يمكنك العودة إلى طلبك دون فقدان العنوان أو التفاصيل.'
            : 'You can go back without losing your address or request details.'}
        </p>
      )}
      {(failed || slow) && (
        <Button contrast="strong" onClick={retry}>
          {ar ? 'إعادة المحاولة' : 'Try again'}
        </Button>
      )}
    </section>
  );
}

// React.lazy caches a rejected import. Replace only this step on explicit retry,
// keeping the wizard, selected pin and guest draft mounted through slow networks.
export function DeferredRequestStep<P extends object>({
  load,
  surface,
  stepProps,
}: {
  load: (retry: boolean) => Promise<{ default: ComponentType<P> }>;
  surface: Surface;
  stepProps: Attributes & PropsWithRef<P>;
}) {
  const [{ Step, attempt }, setAttempt] = useState(() => ({
    Step: lazy(() => load(false)),
    attempt: 0,
  }));
  const retry = () =>
    setAttempt((current) => ({ Step: lazy(() => load(true)), attempt: current.attempt + 1 }));
  return (
    <AsyncBoundary
      key={attempt}
      loading={<StepFeedback surface={surface} retry={retry} />}
      error={<StepFeedback surface={surface} retry={retry} failed />}
    >
      <Step {...stepProps} />
    </AsyncBoundary>
  );
}
