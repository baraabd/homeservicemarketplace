import { RefreshCw, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { checkConnection, isOffline, observeConnectivity, startConnectivity } from './connectivity';
import { nativeRuntime } from './environment';

export function OfflineScreen() {
  const offline = useSyncExternalStore(observeConnectivity, isOffline);
  useEffect(startConnectivity, []);
  if (!offline) return null;
  return <OfflineNotice />;
}

function OfflineNotice() {
  const [continueOffline, dismiss] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempts, setAttempts] = useState(0);
  useEffect(() => {
    if (continueOffline) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [continueOffline]);
  if (continueOffline) return null;
  let ar = document.documentElement.lang === 'ar';
  try {
    ar = (localStorage.getItem('hsm.lang') ?? 'ar') === 'ar';
  } catch {
    /* use page language */
  }
  return (
    <dialog
      ref={dialog}
      onCancel={(event) => event.preventDefault()}
      dir={ar ? 'rtl' : 'ltr'}
      lang={ar ? 'ar' : 'en'}
      className="offline-screen"
      aria-labelledby="offline-title"
      aria-describedby="offline-note"
    >
      <article>
        <span className="offline-mark">
          <WifiOff aria-hidden size={34} />
        </span>
        <h1 id="offline-title">{ar ? 'انقطع الاتصال بالإنترنت' : 'You’re offline'}</h1>
        <p id="offline-note">
          {ar
            ? nativeRuntime
              ? 'تحقّق من بيانات الهاتف أو شبكة واي فاي.'
              : 'تحقّق من اتصال جهازك بالإنترنت.'
            : nativeRuntime
              ? 'Check mobile data or Wi-Fi.'
              : 'Check your internet connection.'}{' '}
          {ar
            ? 'لن تُرسل الطلبات أو المدفوعات تلقائيًا. ستُرسل رسائل الدردشة المعلّقة عند عودة الاتصال إذا بقي التطبيق مفتوحًا.'
            : 'Requests and payments won’t be sent automatically. Pending chat messages resume if you keep the app open.'}
        </p>
        <div className="offline-actions">
          <button
            type="button"
            onClick={() => void checkConnection().then(() => setAttempts((count) => count + 1))}
          >
            <RefreshCw size={18} aria-hidden />
            {ar ? 'إعادة المحاولة' : 'Try again'}
          </button>
          <button type="button" data-testid="offline-continue" onClick={() => dismiss(true)}>
            {ar ? 'متابعة دون اتصال' : 'Continue offline'}
          </button>
        </div>
        <p role="status" key={attempts}>
          {attempts ? (ar ? 'ما زال الاتصال منقطعًا' : 'Still offline') : ''}
        </p>
      </article>
    </dialog>
  );
}
