import { useState } from 'react';
import { LanguageProvider, useLang } from '../../i18n/LanguageContext';
import { lazyPage } from '../../lazy-page';
import { useNavigate } from 'react-router';
import { ShieldAlert, ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from '../../../lib/auth-provider';

const AdminAccessRequest = lazyPage(() => import('./AdminAccessRequest'));

export function AdminAccessRequired() {
  const { user } = useAuth();
  return (
    <LanguageProvider>
      <AccessNotice key={user?.id} />
    </LanguageProvider>
  );
}

function AccessNotice() {
  const navigate = useNavigate();
  const { user, logout, isAuthenticated } = useAuth();
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const canRequest =
    isAuthenticated &&
    user &&
    !user.roles.includes('technical') &&
    !user.roles.includes('admin') &&
    (user.roles.includes('customer') || user.roles.includes('provider'));

  return (
    <div
      lang={lang}
      dir={dir}
      className="min-h-screen flex flex-col items-center justify-center px-4 py-6"
      style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)' }}
    >
      <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl max-w-md w-full p-8 text-center">
        <div className="flex justify-center mb-6">
          <div
            className="w-20 h-20 rounded-2xl bg-gradient-to-br from-slate-700 via-slate-800 to-slate-900 flex items-center justify-center shadow-md"
            data-testid="admin-access-required-icon"
          >
            <ShieldAlert size={36} className="text-white" />
          </div>
        </div>
        <h1
          className="text-slate-900 dark:text-white mb-2"
          style={{ fontSize: '24px', fontWeight: 800 }}
        >
          {ar ? 'تحتاج إلى صلاحية الإدارة' : 'Admin access required'}
        </h1>
        <p
          className="text-slate-500 dark:text-slate-400 mb-6"
          style={{ fontSize: '14px', lineHeight: '1.6' }}
        >
          {user?.email && <bdi className="block break-words">{user.email}</bdi>}
          {ar
            ? 'لا يملك حسابك صلاحية دخول لوحة الإدارة. يمكنك اختيار تطبيق آخر أو تبديل الحساب.'
            : 'Your account does not have admin permissions for this dashboard. Switch accounts or pick another app.'}
        </p>
        <div className="flex flex-col gap-3">
          {canRequest && (
            <>
              <button
                type="button"
                aria-expanded={open}
                aria-controls="admin-request"
                className="min-h-11 rounded-xl bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800"
                onClick={() => setOpen(!open)}
              >
                {ar ? 'طلب صلاحية الإدارة أو متابعة الطلب' : 'Request admin access or check status'}
              </button>
              <div id="admin-request" hidden={!open}>
                {open && <AdminAccessRequest />}
              </div>
            </>
          )}
          <button
            data-testid="admin-access-required-back"
            onClick={() => navigate('/select')}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl bg-slate-700 text-white shadow-md shadow-slate-300 hover:bg-slate-800 active:scale-95 transition-all"
            style={{ fontSize: '14px', fontWeight: 700 }}
          >
            <ArrowLeft size={16} />
            {ar ? 'العودة إلى التطبيقات' : 'Back to apps'}
          </button>
          <button
            data-testid="admin-access-required-logout"
            onClick={async () => {
              try {
                await logout();
              } finally {
                navigate('/login', { replace: true, state: { app: 'admin' } });
              }
            }}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl border-2 border-slate-300 text-slate-700 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-95 transition-all"
            style={{ fontSize: '14px', fontWeight: 700 }}
          >
            <LogOut size={16} />
            {ar ? 'الدخول بحساب آخر' : 'Sign in as a different user'}
          </button>
        </div>
      </div>
    </div>
  );
}
