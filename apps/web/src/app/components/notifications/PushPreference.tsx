import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BellRing } from 'lucide-react';
import type { PushStatus } from '@homeservicemarketplace/contracts';
import {
  disablePush,
  enablePush,
  PushPermissionDenied,
  pushStatus,
} from '../../../runtime/notifications';
import { useLang } from '../../i18n/LanguageContext';

export function PushPreference({ fallback = null }: { fallback?: ReactNode }) {
  const { lang } = useLang();
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'denied' | 'retry' | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void pushStatus(request.signal)
      .then((result) => {
        if (!request.signal.aborted) setStatus(result);
      })
      .catch(() => undefined);
    return () => request.abort();
  }, []);

  if (!status || (!status.available && !status.enabled)) return <>{fallback}</>;
  const ar = lang === 'ar';
  const text =
    error === 'denied'
      ? ar
        ? 'اسمح بالإشعارات من إعدادات جهازك، ثم حاول مجددًا.'
        : 'Allow notifications in your device settings, then try again.'
      : error === 'retry'
        ? ar
          ? 'تعذّر حفظ التغيير. حاول مجددًا.'
          : 'Could not save your change. Try again.'
        : ar
          ? 'تنبيهات الطلبات والمحادثات دون عرض محتوى الرسائل.'
          : 'Order and chat alerts without message previews.';

  async function toggle() {
    const signal = controller.current?.signal;
    if (!status || !signal || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (status.enabled) await disablePush(signal);
      else await enablePush(status, lang === 'ar' ? 'ar' : 'en', signal);
      if (!signal.aborted) setStatus({ ...status, enabled: !status.enabled });
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof PushPermissionDenied ? 'denied' : 'retry');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="mx-3 my-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 text-start text-sm font-bold text-slate-900 focus-visible:outline-blue-600 dark:text-white"
        role="switch"
        aria-checked={status.enabled}
        disabled={busy}
        onClick={toggle}
      >
        <BellRing size={18} aria-hidden />
        <span className="flex-1">{ar ? 'إشعارات هذا الجهاز' : 'Device notifications'}</span>
        <span
          aria-hidden
          className={
            'flex h-6 w-11 rounded-full p-1 ' +
            (status.enabled ? 'justify-end bg-emerald-700' : 'justify-start bg-slate-500')
          }
        >
          <span className="size-4 rounded-full bg-white" />
        </span>
      </button>
      <p
        role="status"
        className={
          'text-xs leading-relaxed ' +
          (error ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-300')
        }
      >
        {busy ? (ar ? 'جارٍ الحفظ…' : 'Saving…') : text}
      </p>
    </div>
  );
}
