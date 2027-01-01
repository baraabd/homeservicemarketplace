import { setupLink } from '../../features/passkeys/passkey-route';
import { useAdminSignOut } from './useAdminSignOut';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { BrandMark } from '../BrandMark';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import * as Dialog from '@radix-ui/react-dialog';
import {
  Activity,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  DollarSign,
  FileText,
  Gift,
  LayoutDashboard,
  KeyRound,
  LifeBuoy,
  LogOut,
  Menu,
  Radio,
  Moon,
  Settings,
  Sun,
  Users,
  X,
  LayoutGrid,
  UsersRound,
} from 'lucide-react';
import { useLang, LangToggle } from '../../i18n/LanguageContext';
import { useAuthIdentity } from '../../../lib/use-auth-identity';
import { useAuth } from '../../../lib/auth-provider';
import { usePendingPaymentsCount } from '../../features/annual-plans/usePendingPaymentsCount';
import { useSupportStats } from '../../../lib/support/support-api';
import { useTechnicalStats } from '../../../lib/technical/technical-api';
import { AdminRouteContent } from './AdminRouteContent';
import { resolveAdminRoute, sectionPath, navigationSection } from './admin-routes';
import '../../features/admin-provider-review/admin-review.css';
import { AdminNotificationsBell } from './AdminNotificationsBell';
import { useAdminHeaderOffset } from './useAdminHeaderOffset';

const NAV_ITEMS = [
  { id: 'dashboard', icon: LayoutDashboard, en: 'Dashboard', ar: 'لوحة التحكم' },
  { id: 'catalog', icon: LayoutGrid, en: 'Services', ar: 'إدارة الخدمات' },
  { id: 'users', icon: Users, en: 'User Control', ar: 'إدارة المستخدمين' },
  { id: 'team', icon: UsersRound, en: 'Team & permissions', ar: 'الفريق والصلاحيات' },
  { id: 'support', icon: LifeBuoy, en: 'Support & disputes', ar: 'الدعم والنزاعات' },
  { id: 'providers', icon: BriefcaseBusiness, en: 'Providers', ar: 'إدارة المهنيين' },
  { id: 'financials', icon: DollarSign, en: 'Financials', ar: 'الماليات' },
  { id: 'programs', icon: Gift, en: 'Ambassadors & rewards', ar: 'السفراء والمكافآت' },
  { id: 'tracking', icon: ChartNoAxesCombined, en: 'Visit analytics', ar: 'تحليلات الزيارات' },
  { id: 'technical-errors', icon: Activity, en: 'Error monitor', ar: 'مراقبة الأخطاء' },
  { id: 'realtime', icon: Radio, en: 'Monitoring dashboard', ar: 'لوحة المراقبة' },
  { id: 'settings', icon: Settings, en: 'Settings', ar: 'الإعدادات' },
  { id: 'audit', icon: FileText, en: 'Audit Logs', ar: 'سجل التدقيق' },
] as const;

// Admin is a full-width, role-gated route tree. The URL owns navigation so a
// refresh, login round trip, deep link, and browser Back show the same surface.
export function AdminDashboard() {
  const { lang, dir, darkMode, toggleDarkMode } = useLang();
  const { shellRef, headerRef } = useAdminHeaderOffset();
  const { user } = useAuth();
  const adminAccess = Boolean(user?.roles?.includes('admin'));
  const pendingPayments = usePendingPaymentsCount(adminAccess ? user?.id : undefined);
  const technicalAccess = Boolean(user?.roles?.includes('technical'));
  const identity = useAuthIdentity();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { signOut, signingOut, signOutError } = useAdminSignOut();
  const mainRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusToContent = useRef(false);
  const previousPath = useRef(location.pathname);
  const isAr = lang === 'ar';
  const route = resolveAdminRoute(location.pathname);
  const activeSection = navigationSection(route);
  // A mounted desk owns its polling cadence. The shell still observes the
  // same cache entry for the badge without starting a second timer.
  const supportStats = useSupportStats({
    enabled: adminAccess && !(route.kind === 'section' && route.section === 'support'),
    badge: true,
  });
  const technicalStats = useTechnicalStats({
    enabled: technicalAccess && activeSection !== 'technical-errors',
    badge: true,
  });
  const showTechnicalStats = technicalAccess && !technicalStats.isError;
  const navigationItems = NAV_ITEMS.filter(
    (item) =>
      (item.id !== 'team' || isPrimaryAdmin(user)) &&
      ((item.id !== 'realtime' && item.id !== 'technical-errors') || technicalAccess) &&
      ((item.id !== 'tracking' && item.id !== 'programs') || adminAccess),
  );
  const active = navigationItems.find((item) => item.id === activeSection);
  const title =
    route.kind === 'provider'
      ? isAr
        ? 'مراجعة ملف المهني'
        : 'Provider review'
      : route.kind === 'policies'
        ? isAr
          ? 'سياسات التوثيق'
          : 'Verification policies'
        : route.kind === 'notFound'
          ? isAr
            ? 'الصفحة غير موجودة'
            : 'Page not found'
          : (active?.[lang] ?? (isAr ? 'مراجعة الطلبات' : 'Application review'));

  const displayName = identity.displayName ?? '';
  const email = identity.email ?? '';
  const roleLabel = isAr ? 'مدير المنصة' : 'Platform Administrator';

  useEffect(() => {
    if (previousPath.current !== location.pathname) {
      returnFocusToContent.current = true;
      setMobileOpen(false);
      // Native focus scrolls a long main landmark beneath the sticky topbar.
      // Route changes start at the page heading; URL-only filters keep their
      // position, and a targeted fragment keeps its own scroll destination.
      mainRef.current?.focus({ preventScroll: true });
      if (!location.hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      previousPath.current = location.pathname;
    }
  }, [location.pathname, location.hash]);

  const navigation = (mobile = false) => (
    <nav
      aria-label={isAr ? 'التنقل في الإدارة' : 'Admin navigation'}
      className="flex flex-1 flex-col gap-1 px-3 py-4"
    >
      {navigationItems.map(({ id, icon: Icon, en, ar }) => (
        <button
          key={id}
          type="button"
          data-testid={mobile ? `mobile-nav-${id}` : `nav-${id}`}
          aria-current={activeSection === id ? 'page' : undefined}
          onClick={() => {
            navigate(sectionPath(id));
            setMobileOpen(false);
          }}
          className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-4 py-3 text-start text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${activeSection === id ? 'bg-amber-500 font-bold text-slate-950 shadow-lg shadow-amber-950/20' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`}
        >
          <Icon aria-hidden="true" size={18} className="shrink-0" />
          <span>{isAr ? ar : en}</span>
          {id === 'financials' && !!pendingPayments && (
            <span
              data-testid={mobile ? 'mobile-annual-pending-count' : 'admin-annual-pending-count'}
              aria-label={
                isAr
                  ? `${pendingPayments} طلب شراء باقة قيد المراجعة`
                  : `${pendingPayments} pending plan purchases`
              }
              className="ms-auto rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold tabular-nums text-sky-950"
            >
              {pendingPayments}
            </span>
          )}
          {id === 'technical-errors' && showTechnicalStats && technicalStats.data && (
            <span
              data-testid={
                mobile ? 'mobile-technical-active-count' : 'admin-technical-active-count'
              }
              aria-label={
                isAr
                  ? `${technicalStats.data.active} أعطال نشطة`
                  : `${technicalStats.data.active} active incidents`
              }
              className={`ms-auto rounded-full px-2 py-0.5 text-xs font-bold ${technicalStats.data.critical ? 'bg-rose-600 text-white' : 'bg-white/15'}`}
            >
              {technicalStats.data.active}
            </span>
          )}
          {id === 'support' && !supportStats.isError && supportStats.data && (
            <span
              data-testid={
                mobile ? 'mobile-support-unclosed-count' : 'admin-support-unclosed-count'
              }
              aria-label={
                isAr
                  ? `${supportStats.data.counts.unclosed} تذاكر غير مغلقة`
                  : `${supportStats.data.counts.unclosed} unclosed tickets`
              }
              className="ms-auto rounded-full bg-white/15 px-2 py-0.5 text-xs font-bold"
            >
              {supportStats.data.counts.unclosed}
            </span>
          )}
        </button>
      ))}
    </nav>
  );

  const brand = (
    <div className="flex items-center gap-3 border-b border-white/10 px-5 py-6">
      <BrandMark />
      <div>
        <p className="font-extrabold text-white">{isAr ? 'بأمرك' : 'BAmrak'}</p>
        <p className="text-xs text-slate-400">{isAr ? 'لوحة الإدارة' : 'Admin Panel'}</p>
      </div>
    </div>
  );

  return (
    <div
      ref={shellRef}
      className={`min-h-screen ${darkMode ? 'dark bg-slate-900 text-slate-100' : 'bg-slate-50 text-slate-900'}`}
      dir={dir}
      lang={lang}
      style={{ fontFamily: isAr ? "'Cairo','Inter',sans-serif" : "'Inter',sans-serif" }}
    >
      {/* R17-D: anchored inside the viewport while hidden. In RTL the static
          position plus sr-only's -1px margin put it one pixel past the edge,
          which made narrow Arabic admin pages scroll horizontally. Padding
          applies only when focused, so the hidden link stays 1px wide. */}
      <a
        href="#admin-content"
        className="sr-only start-1 top-1 z-50 rounded-xl bg-amber-500 text-slate-950 focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:p-3"
      >
        {isAr ? 'انتقل إلى المحتوى' : 'Skip to content'}
      </a>
      <div data-admin-layout className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col overflow-y-auto bg-slate-900 dark:bg-slate-950 lg:flex">
          {brand}
          {navigation()}
          <div className="border-t border-white/10 px-4 py-4">
            <div className="flex items-center gap-3">
              <BrandMark status testId="admin-sidebar-avatar" />
              <div className="min-w-0 flex-1">
                <p
                  data-testid="admin-sidebar-name"
                  className="truncate text-sm font-semibold text-white"
                >
                  {displayName}
                </p>
                <p data-testid="admin-sidebar-email" className="truncate text-xs text-slate-400">
                  {email || roleLabel}
                </p>
                {isPrimaryAdmin(user) && (
                  <p className="text-xs font-bold text-amber-300">
                    {isAr ? 'المسؤول الرئيسي' : 'Primary administrator'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                disabled={signingOut}
                aria-label={isAr ? 'تسجيل الخروج' : 'Sign out'}
                className="flex size-11 items-center justify-center rounded-xl text-slate-300 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <LogOut size={18} />
              </button>
            </div>
            {signOutError && (
              <p role="alert" className="mt-2 text-sm text-rose-300">
                {isAr ? 'تعذر تسجيل الخروج. حاول مجدداً.' : 'Could not sign out. Please try again.'}
              </p>
            )}
          </div>
        </aside>
        <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50 lg:hidden" />
            <Dialog.Content
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                (returnFocusToContent.current ? mainRef.current : menuButtonRef.current)?.focus({
                  preventScroll: true,
                });
                returnFocusToContent.current = false;
              }}
              dir={dir}
              aria-describedby={undefined}
              className="fixed inset-y-0 start-0 z-50 flex w-72 max-w-full flex-col overflow-y-auto bg-slate-900 shadow-2xl lg:hidden"
            >
              <Dialog.Title className="sr-only">
                {isAr ? 'التنقل في الإدارة' : 'Admin navigation'}
              </Dialog.Title>
              {brand}
              <Dialog.Close
                aria-label={isAr ? 'إغلاق القائمة' : 'Close navigation'}
                className="absolute end-2 top-2 flex size-11 items-center justify-center rounded-xl text-slate-300 focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <X size={18} />
              </Dialog.Close>
              {navigation(true)}
              <button
                type="button"
                disabled={signingOut}
                onClick={() => void signOut()}
                className="m-4 flex min-h-11 items-center gap-3 rounded-xl px-4 text-white"
              >
                <LogOut size={18} />
                {isAr ? 'تسجيل الخروج' : 'Sign out'}
              </button>
              {signOutError && (
                <p role="alert" className="mx-4 mb-4 text-sm text-rose-300">
                  {isAr
                    ? 'تعذر تسجيل الخروج. حاول مجدداً.'
                    : 'Could not sign out. Please try again.'}
                </p>
              )}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <div className="flex min-w-0 flex-1 flex-col">
          <header
            ref={headerRef}
            data-testid="admin-topbar"
            className="sticky top-0 z-20 flex min-h-20 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-800 lg:px-6"
          >
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                ref={menuButtonRef}
                aria-label={isAr ? 'فتح القائمة' : 'Open navigation'}
                aria-expanded={mobileOpen}
                onClick={() => {
                  returnFocusToContent.current = false;
                  setMobileOpen(true);
                }}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 focus-visible:ring-2 focus-visible:ring-amber-500 dark:bg-slate-700 lg:hidden"
              >
                <Menu size={20} />
              </button>
              <h1 className="min-w-0 text-sm font-extrabold sm:text-lg">{title}</h1>
            </div>
            <div className="flex items-center gap-2 [&>button]:min-h-11 [&>button]:min-w-11">
              <button
                type="button"
                onClick={toggleDarkMode}
                aria-label={
                  isAr
                    ? darkMode
                      ? 'الوضع الفاتح'
                      : 'الوضع الداكن'
                    : darkMode
                      ? 'Light theme'
                      : 'Dark theme'
                }
                className="flex size-11 items-center justify-center rounded-xl bg-slate-100 focus-visible:ring-2 focus-visible:ring-amber-500 dark:bg-slate-700"
              >
                {darkMode ? <Sun size={18} /> : <Moon size={18} />}
              </button>
              <LangToggle />
              <AdminNotificationsBell lang={lang} />
              <BrandMark status testId="admin-topbar-avatar" />
            </div>
          </header>
          <main
            id="admin-content"
            ref={mainRef}
            tabIndex={-1}
            className="min-w-0 flex-1 p-4 outline-none lg:p-6"
          >
            {activeSection === 'dashboard' && isPrimaryAdmin(user) && (
              <Link
                to={setupLink}
                className="mb-4 inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
              >
                <KeyRound size={17} className="shrink-0" aria-hidden />
                {isAr ? 'إدارة مفاتيح مرور المسؤول الرئيسي' : 'Manage administrator passkeys'}
              </Link>
            )}
            {showTechnicalStats &&
              !!technicalStats.data?.critical &&
              activeSection !== 'technical-errors' && (
                <div
                  role="status"
                  className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900"
                >
                  <p className="text-sm font-bold">
                    {isAr
                      ? `${technicalStats.data.critical} أعطال تقنية بأولوية قصوى تحتاج معالجة`
                      : `${technicalStats.data.critical} critical technical incidents need attention`}
                  </p>
                  <Link
                    className="inline-flex min-h-11 items-center rounded-xl border border-rose-300 px-4 text-sm font-bold"
                    to="/admin/technical-errors?priority=CRITICAL"
                  >
                    {isAr ? 'عرض الأعطال' : 'Review incidents'}
                  </Link>
                </div>
              )}
            <AdminRouteContent
              route={route}
              desk={{
                pendingPayments,
                support:
                  user?.roles.includes('admin') && !supportStats.isError
                    ? supportStats.data?.counts.unclosed
                    : undefined,
              }}
            />
          </main>
        </div>
      </div>
    </div>
  );
}
