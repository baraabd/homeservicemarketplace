import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { isAxiosError } from 'axios';
import { Activity, LockKeyhole, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../../lib/auth-provider';
import { sanitizeAuthReturnTo } from '../../../lib/auth-return-to';
import { LanguageProvider, LangToggle, useLang } from '../../i18n/LanguageContext';
import { TechnicalMonitor } from './TechnicalMonitor';
import './technical-monitor.css';

function safeTechnicalTarget(raw: unknown) {
  const target = sanitizeAuthReturnTo(raw);
  return target && /^\/technical\/incidents(?:\/[a-zA-Z0-9_-]+)?(?:\?[^#]*)?$/u.test(target)
    ? target
    : '/technical/incidents';
}

export function TechnicalLoginPage() {
  return (
    <LanguageProvider>
      <TechnicalLogin />
    </LanguageProvider>
  );
}

function TechnicalLogin() {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const { user, isLoading, isAuthenticated, technicalLogin, logout, logoutState } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const returnTo = safeTechnicalTarget((location.state as { returnTo?: unknown } | null)?.returnTo);
  if (isLoading)
    return (
      <p className="p-8" role="status">
        {ar ? 'جارٍ التحقق من الجلسة…' : 'Checking session…'}
      </p>
    );
  if (user?.roles.includes('technical')) return <Navigate to={returnTo} replace />;
  if (user?.roles.includes('admin')) return <Navigate to="/admin/technical-errors" replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true);
    setError('');
    try {
      await technicalLogin(
        String(fields.get('email') ?? '').trim(),
        String(fields.get('password') ?? ''),
      );
      form.reset();
      navigate(returnTo, { replace: true });
    } catch (failure) {
      const status = isAxiosError(failure) ? failure.response?.status : undefined;
      setError(
        status === 429
          ? ar
            ? 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.'
            : 'Too many attempts. Wait a little before trying again.'
          : status === 401 || status === 403
            ? ar
              ? 'تعذر الدخول بهذه البيانات. تحقق من البريد وكلمة المرور وصلاحية الحساب.'
              : 'Sign-in failed. Check your email, password and account access.'
            : ar
              ? 'تعذر تأكيد الدخول الآن. أعد المحاولة عند عودة الاتصال.'
              : 'Sign-in could not be confirmed. Retry when the connection is available.',
      );
      form.reset();
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="tm-login tm-panel" dir={dir} lang={lang}>
      <section className="tm-card tm-login-card tm-stack" aria-labelledby="technical-login-title">
        <div className="tm-row tm-between">
          <span className="tm-login-mark">
            <ShieldCheck size={26} aria-hidden="true" />
          </span>
          <LangToggle />
        </div>
        <div>
          <p className="tm-muted">FixNow · {ar ? 'الفريق التقني' : 'Technical team'}</p>
          <h1 id="technical-login-title" className="tm-heading">
            {ar ? 'بوابة مراقبة الأخطاء' : 'Incident response portal'}
          </h1>
          <p className="tm-muted">
            {ar
              ? 'أدخل بيانات حساب الفريق المخصص لك من مدير المنصة.'
              : 'Use the dedicated team account provided by your platform administrator.'}
          </p>
        </div>
        {isAuthenticated ? (
          <div className="tm-stack">
            <p className="tm-warning">
              {ar
                ? 'أنت مسجل بحساب لا يملك صلاحية الفريق التقني. سجّل الخروج للدخول بحساب الفريق.'
                : 'Your current account does not have technical access. Sign out to use your team account.'}
            </p>
            <button className="tm-button" type="button" onClick={() => void logout()}>
              {ar ? 'تسجيل الخروج' : 'Sign out'}
            </button>
          </div>
        ) : (
          <form className="tm-stack" onSubmit={(event) => void submit(event)}>
            <label className="tm-field">
              {ar ? 'البريد الإلكتروني' : 'Email'}
              <input
                className="tm-input"
                name="email"
                type="email"
                dir="ltr"
                autoComplete="username"
                maxLength={254}
                required
                disabled={pending}
              />
            </label>
            <label className="tm-field">
              {ar ? 'كلمة المرور' : 'Password'}
              <input
                className="tm-input"
                name="password"
                type="password"
                dir="ltr"
                autoComplete="current-password"
                maxLength={128}
                required
                disabled={pending}
              />
            </label>
            {error && (
              <p className="tm-error" role="alert">
                {error}
              </p>
            )}
            {logoutState === 'unconfirmed' && (
              <p className="tm-warning">
                {ar
                  ? 'تعذر تأكيد إنهاء الجلسة السابقة على الخادم.'
                  : 'The server could not confirm the previous sign-out.'}
              </p>
            )}
            <button className="tm-button tm-button-primary w-full" disabled={pending}>
              <LockKeyhole size={17} aria-hidden="true" />
              {pending
                ? ar
                  ? 'جارٍ الدخول…'
                  : 'Signing in…'
                : ar
                  ? 'الدخول للفريق التقني'
                  : 'Sign in to technical portal'}
            </button>
          </form>
        )}
        <p className="tm-muted">
          {ar
            ? 'لإنشاء حساب أو استعادة كلمة المرور، تواصل مع مدير المنصة.'
            : 'For account creation or password recovery, contact your platform administrator.'}
        </p>
        <Link to="/select" className="tm-muted">
          {ar ? 'العودة إلى التطبيقات' : 'Back to apps'}
        </Link>
      </section>
    </main>
  );
}

export function TechnicalPortalPage() {
  return (
    <LanguageProvider>
      <TechnicalPortal />
    </LanguageProvider>
  );
}

function TechnicalPortal() {
  const { lang, dir } = useLang();
  const { user, logout, logoutState } = useAuth();
  const navigate = useNavigate();
  const { incidentId } = useParams();
  const [pending, setPending] = useState(false);
  const ar = lang === 'ar';
  return (
    <div className="tm-screen tm-panel" dir={dir} lang={lang}>
      <a className="sr-only focus:not-sr-only focus:block focus:p-4" href="#technical-content">
        {ar ? 'انتقل إلى المحتوى' : 'Skip to content'}
      </a>
      <header className="tm-header tm-row tm-between">
        <div className="tm-row">
          <Activity size={25} aria-hidden="true" />
          <div>
            <h1 className="font-bold">{ar ? 'غرفة العمليات التقنية' : 'Technical operations'}</h1>
            <p className="text-sm text-slate-300">
              {user?.firstName} {user?.lastName}
            </p>
          </div>
        </div>
        <div className="tm-row">
          {user?.roles.includes('admin') && (
            <Link className="text-sm underline" to="/admin/technical-errors">
              {ar ? 'لوحة الإدارة' : 'Admin dashboard'}
            </Link>
          )}
          <LangToggle />
          <button
            type="button"
            className="tm-button"
            disabled={pending}
            onClick={() => {
              setPending(true);
              void logout()
                .then(() => navigate('/technical/login', { replace: true }))
                .finally(() => setPending(false));
            }}
          >
            <LogOut size={17} aria-hidden="true" />
            {ar ? 'خروج' : 'Sign out'}
          </button>
        </div>
      </header>
      <main id="technical-content" className="tm-screen-content tm-stack" tabIndex={-1}>
        {logoutState === 'unconfirmed' && (
          <p role="alert" className="tm-warning">
            {ar ? 'تعذر تأكيد تسجيل الخروج على الخادم.' : 'Server sign-out was not confirmed.'}
          </p>
        )}
        <TechnicalMonitor incidentId={incidentId} basePath="/technical/incidents" />
      </main>
    </div>
  );
}
