import { lazy, useState } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  useMatch,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router';
import { isStaffSession } from '../../../lib/staff-access';
import { LoginScreen } from '../../components/auth/AuthScreens';
import { AUTH_EXPERIENCES } from '../../../lib/auth-experience';
import { Activity, LogOut, Radio, ShieldCheck } from 'lucide-react';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useAuth } from '../../../lib/auth-provider';
import { sanitizeAuthReturnTo } from '../../../lib/auth-return-to';
import { LanguageProvider, LangToggle, useLang } from '../../i18n/LanguageContext';
import { TechnicalMonitor } from './TechnicalMonitor';
import './technical-monitor.css';

const RealtimeDashboard = lazy(() => import('./RealtimeDashboard'));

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
  const { user, isLoading, isAuthenticated, login, verifyOtp, resendOtp, logout, logoutState } =
    useAuth();
  const location = useLocation();
  const returnTo = safeTechnicalTarget((location.state as { returnTo?: unknown } | null)?.returnTo);
  if (isLoading)
    return (
      <p className="p-8" role="status">
        {ar ? 'جارٍ التحقق من الجلسة…' : 'Checking session…'}
      </p>
    );
  if (isStaffSession(user?.roles)) return <Navigate to="/staff" replace />;
  if (user?.roles.includes('technical')) return <Navigate to={returnTo} replace />;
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
          <p className="tm-muted">BAmrak · {ar ? 'الفريق التقني' : 'Technical team'}</p>
          <h1 id="technical-login-title" className="tm-heading">
            {ar ? 'بوابة مراقبة الأخطاء' : 'Incident response portal'}
          </h1>
          <p className="tm-muted">
            {ar
              ? 'استخدم البريد الإلكتروني المخصص للفريق لتلقّي رمز تحقق.'
              : 'Use your team email to receive a verification code.'}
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
          <div className="tm-stack">
            <LoginScreen
              embedded
              technical
              channel="email"
              configuration={{ status: 'ready' }}
              experience={AUTH_EXPERIENCES.admin}
              onLogin={(email) => login({ email })}
              onOtpVerify={verifyOtp}
              onOtpResend={resendOtp}
            />
            {logoutState === 'unconfirmed' && (
              <p className="tm-warning">
                {ar
                  ? 'تعذر تأكيد إنهاء الجلسة السابقة على الخادم.'
                  : 'The server could not confirm the previous sign-out.'}
              </p>
            )}
          </div>
        )}
        <p className="tm-muted">
          {ar
            ? 'لإنشاء حساب تقني، تواصل مع مدير المنصة.'
            : 'For account creation, contact your platform administrator.'}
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
