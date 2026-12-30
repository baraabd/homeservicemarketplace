import { useSyncExternalStore } from 'react';
import { useLang } from '../i18n/LanguageContext';

function subscribe(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}
const online = () => navigator.onLine;

export function BrandMark({ status = false, testId }: { status?: boolean; testId?: string }) {
  const ar = useLang().lang === 'ar';
  const connected = useSyncExternalStore(subscribe, online, () => false);
  return (
    <span
      data-testid={testId}
      className="relative inline-flex size-12 shrink-0 rounded-2xl bg-white shadow-sm"
    >
      <img src="/bamrak/mark.svg" alt={ar ? 'بأمرك' : 'BAmrak'} width="48" height="48" />
      {status && (
        <span
          role="img"
          aria-label={connected ? (ar ? 'متصل' : 'Online') : ar ? 'غير متصل' : 'Offline'}
          className={
            'absolute -bottom-0.5 -end-0.5 size-3.5 rounded-full border-2 border-white ' +
            (connected ? 'bg-emerald-500' : 'bg-slate-800')
          }
        />
      )}
    </span>
  );
}
