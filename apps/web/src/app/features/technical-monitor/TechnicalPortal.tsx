import { lazy, useState, type FormEvent } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  useMatch,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router';
import { isAxiosError } from 'axios';
import { Activity, LockKeyhole, LogOut, Radio, ShieldCheck } from 'lucide-react';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useAuth } from '../../../lib/auth-provider';
import { sanitizeAuthReturnTo } from '../../../lib/auth-return-to';
import { LanguageProvider, LangToggle, useLang } from '../../i18n/LanguageContext';
import { TechnicalMonitor } from './TechnicalMonitor';
import './technical-monitor.css';

const RealtimeDashboard = lazy(() => import('./RealtimeDashboard'));

const signInErrors = {
  credentials: {
    ar: 'تعذر الدخول بهذه البيانات. تحقق من البريد وكلمة المرور المخصصين للفريق التقني.',
    en: 'Sign-in failed. Check your dedicated team email and password.',
  },
  limit: {
    ar: 'محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.',
    en: 'Too many attempts. Wait a little before trying again.',
  },
  unavailable: {
    ar: 'تعذر تأكيد الدخول الآن. تحقق من الاتصال ثم أعد المحاولة.',
    en: 'Sign-in could not be confirmed. Check your connection and try again.',
  },
};

function signInIssue(failure: unknown): keyof typeof signInErrors {
  const status = isAxiosError(failure) ? failure.response?.status : undefined;
  if (status === 429) return 'limit';
  if (status === 400 || status === 401 || status === 403) return 'credentials';
  return 'unavailable';
}

function safeTechnicalTarget(raw: unknown) {
  const target = sanitizeAuthReturnTo(raw);
  return target &&
    /^\/technical\/(?:realtime|incidents(?:\/[a-zA-Z0-9_-]+)?)(?:\?[^#]*)?$/u.test(target)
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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<keyof typeof signInErrors | null>(null);
  const returnTo = safeTechnicalTarget((location.state as { returnTo?: unknown } | null)?.returnTo);
  if (isLoading)
    return (
      <p className="p-8" role="status">
        {ar ? 'جارٍ التحقق من الجلسة…' : 'Checking session…'}
      </p>
    );
  // Only a confirmed team session can enter the portal, including after a fresh sign-in.
  if (user?.roles.includes('technical')) return <Navigate to={returnTo} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true);
    setError(null);
    try {
      await technicalLogin(
        String(fields.get('email') ?? '').trim(),
        String(fields.get('password') ?? ''),
      );
      form.reset();
    } catch (failure) {
      setError(signInIssue(failure));
      const password = form.elements.namedItem('password');
      if (password instanceof HTMLInputElement) {
        password.value = '';
        password.focus();
      }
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
              ? 'استخدم البريد وكلمة المرور اللذين زوّدك بهما مدير المنصة. لا تحتاج إلى رمز تحقق.'
              : 'Use the team email and password provided by your administrator. No verification code is needed.'}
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
          <form
            className="tm-stack"
            aria-busy={pending}
            onSubmit={(event) => void submit(event)}
            onInput={() => setError(null)}
          >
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
                readOnly={pending}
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
                readOnly={pending}
                aria-describedby={error ? 'technical-login-error' : undefined}
              />
            </label>
            {error && (
              <p className="tm-error" role="alert" id="technical-login-error">
                {signInErrors[error][lang]}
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
        <div className="tm-row tm-between">
          {!isAuthenticated && (
            <Link to="/admin/technical-errors" className="tm-directory-link">
              {ar ? 'دخول المسؤولين برمز تحقق' : 'Admin sign-in with verification code'}
            </Link>
          )}
          <Link to="/select" className="tm-directory-link">
            {ar ? 'العودة إلى التطبيقات' : 'Back to apps'}
          </Link>
        </div>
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
  const realtime = useMatch('/technical/realtime');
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
            <Link
              className="text-sm underline"
              to={realtime ? '/admin/realtime' : '/admin/technical-errors'}
            >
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
        <nav
          className="tm-sections"
          aria-label={ar ? 'مساحة الفريق التقني' : 'Technical workspace'}
        >
          <NavLink to="/technical/incidents">
            <Activity size={18} aria-hidden="true" />
            {ar ? 'مراقبة الأخطاء' : 'Error monitor'}
          </NavLink>
          <NavLink to="/technical/realtime">
            <Radio size={18} aria-hidden="true" />
            {ar ? 'لوحة المراقبة' : 'Monitoring dashboard'}
          </NavLink>
        </nav>
        {realtime ? (
          <AsyncBoundary>
            <RealtimeDashboard />
          </AsyncBoundary>
        ) : (
          <TechnicalMonitor incidentId={incidentId} basePath="/technical/incidents" />
        )}
      </main>
    </div>
  );
}
