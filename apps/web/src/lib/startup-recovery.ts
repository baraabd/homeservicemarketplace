import { currentTechnicalApplication } from './technical/technical-application';
import { sendStartupSignal } from './technical/technical-startup';

function message(lang: string, text: string) {
  const line = document.createElement('p');
  line.lang = lang;
  line.dir = lang === 'ar' ? 'rtl' : 'ltr';
  line.textContent = text;
  return line;
}

// Keep the original public article, never user-entered DOM or a private route.
// React can detach it before a first-render failure reaches the boundary.
export function createRecovery() {
  const original = document.querySelector('#root > article:first-child');
  const path = location.pathname;
  let handled = false;
  return () => {
    if (handled) return;
    handled = true;
    document.getElementById('startup-loading')?.setAttribute('hidden', '');
    document.querySelector('.startup-delayed')?.remove();

    const panel = document.createElement('div');
    panel.id = 'startup-error';
    panel.setAttribute('data-nosnippet', '');
    const alert = document.createElement('div');
    alert.setAttribute('role', 'alert');
    alert.append(
      message('ar', 'تعذّر بدء التطبيق. أعد تحميل الصفحة للمحاولة مجددًا.'),
      message('en', 'The application could not start. Reload the page to try again.'),
    );
    const retry = document.createElement('button');
    retry.id = 'startup-retry';
    retry.type = 'button';
    retry.textContent = 'إعادة المحاولة / Retry';
    retry.addEventListener('click', () => location.reload());
    panel.append(alert, retry);
    if (original && path === location.pathname && !original.isConnected)
      document.body.prepend(original);
    document.body.prepend(panel);
    retry.focus({ preventScroll: true });
    void sendStartupSignal('WEB_BOOT', currentTechnicalApplication());
  };
}
