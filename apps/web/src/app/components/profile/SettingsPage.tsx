import { lazy, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../../../lib/auth-provider';
// @ts-ignore – motion/react is the correct package path
import { motion, AnimatePresence } from 'motion/react';
import { ChevronLeft, ChevronRight, LogOut, AlertTriangle } from 'lucide-react';
import { useLang, LangToggle } from '../../i18n/LanguageContext';
import { AsyncBoundary } from '../../AsyncBoundary';
import {
  LEGAL_PAGES,
  legalPath,
  type LegalPageId,
} from '../../features/legal/copy/legal-documents.copy';

const AccountSignInSettings = lazy(() =>
  import('./AccountSignInSettings').then((module) => ({ default: module.AccountSignInSettings })),
);

// ─── Reusable Toggle ──────────────────────────────────────────────────────────
function SettingsToggle({
  enabled,
  onChange,
  label,
  sub,
}: {
  enabled: boolean;
  onChange: () => void;
  label: string;
  sub?: string;
}) {
  // K02 — a real switch: role, checked state and the visible label as its
  // name; the hit area is 44px tall around the 24px track.
  const labelId = `settings-toggle-${label.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="flex items-center justify-between py-3.5 px-4">
      <div className="flex-1 min-w-0 me-4">
        <p
          id={labelId}
          className="text-slate-800 dark:text-slate-100"
          style={{ fontSize: '14px', fontWeight: 500 }}
        >
          {label}
        </p>
        {sub && (
          <p className="text-slate-400 dark:text-slate-500 mt-0.5" style={{ fontSize: '11px' }}>
            {sub}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby={labelId}
        onClick={onChange}
        className="flex h-11 w-14 flex-shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        <span
          className={`w-11 h-6 rounded-full border-2 transition-all duration-300 flex items-center px-0.5 ${
            enabled
              ? 'bg-amber-500 border-amber-500'
              : 'bg-slate-200 dark:bg-slate-600 border-slate-200 dark:border-slate-600'
          }`}
        >
          <motion.span
            className="block w-4 h-4 rounded-full bg-white shadow-sm"
            animate={{ x: enabled ? (document.documentElement.dir === 'rtl' ? -20 : 20) : 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
          />
        </span>
      </button>
    </div>
  );
}

// ─── Section wrapper ──────────────────────────────────────────────────────────
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <p
        className="px-4 mb-2 text-slate-400 dark:text-slate-500"
        style={{
          fontSize: '11px',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
        }}
      >
        {title}
      </p>
      <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden divide-y divide-slate-50 dark:divide-slate-700">
        {children}
      </div>
    </div>
  );
}

interface SettingsPageProps {
  onBack: () => void;
  children?: React.ReactNode;
}

export function SettingsPage({ onBack, children }: SettingsPageProps) {
  const { lang, dir, darkMode, toggleDarkMode } = useLang();
  const navigate = useNavigate();
  const { logout, user } = useAuth();

  const [signOutModal, setSignOutModal] = useState(false);

  const L = {
    title: lang === 'ar' ? 'الإعدادات' : 'Settings',
    appearance: lang === 'ar' ? 'المظهر' : 'Appearance',
    darkMode: lang === 'ar' ? 'الوضع الليلي' : 'Dark Mode',
    darkModeSub: lang === 'ar' ? 'تغيير مظهر التطبيق' : 'Toggle app appearance',
    language: lang === 'ar' ? 'اللغة' : 'Language',
    langSub: lang === 'ar' ? 'العربية / الإنجليزية' : 'Arabic / English',
    notifications: lang === 'ar' ? 'الإشعارات' : 'Notifications',
    inApp: lang === 'ar' ? 'الإشعارات داخل التطبيق' : 'In-app notifications',
    inAppSub:
      lang === 'ar'
        ? 'تظهر في جرس الإشعارات، ومنها تنبيهات العروض الجديدة.'
        : 'Shown under the bell, including new bid alerts.',
    channelsUnavailable:
      lang === 'ar'
        ? 'لا يتوفر بعد اختيار إشعارات الجهاز أو البريد أو الرسائل النصية، ولا يُرسل التطبيق أيًّا منها.'
        : 'Choosing push, email or SMS notifications isn’t available yet, and the app sends none of them.',
    privacy: lang === 'ar' ? 'الخصوصية' : 'Privacy',
    location: lang === 'ar' ? 'خدمات الموقع' : 'Location Services',
    locationSub: lang === 'ar' ? 'للتطابق الأفضل مع المحترفين' : 'For better pro matching',
    dataShare: lang === 'ar' ? 'مشاركة بيانات الاستخدام' : 'Share Usage Data',
    dataShareSub: lang === 'ar' ? 'يساعدنا في تحسين التطبيق' : 'Helps us improve the app',
    about: lang === 'ar' ? 'حول التطبيق' : 'About',
    version: lang === 'ar' ? 'الإصدار' : 'Version',
    terms: lang === 'ar' ? 'الشروط والأحكام' : 'Terms & Conditions',
    privacy2: lang === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy',
    rateApp: lang === 'ar' ? 'قيّم التطبيق' : 'Rate the App',
    back: lang === 'ar' ? 'رجوع' : 'Back',
    legal: lang === 'ar' ? 'المعلومات القانونية' : 'Legal',
    signOut: lang === 'ar' ? 'تسجيل الخروج' : 'Sign Out',
    signOutQ:
      lang === 'ar' ? 'هل أنت متأكد من تسجيل الخروج؟' : 'Are you sure you want to sign out?',
    cancel: lang === 'ar' ? 'إلغاء' : 'Cancel',
    confirm: lang === 'ar' ? 'تسجيل الخروج' : 'Sign Out',
  };

  return (
    <>
      <motion.div
        className="absolute inset-0 flex flex-col bg-slate-50 dark:bg-slate-900"
        initial={{ x: dir === 'rtl' ? '-100%' : '100%' }}
        animate={{ x: 0 }}
        exit={{ x: dir === 'rtl' ? '-100%' : '100%' }}
        transition={{ type: 'spring', stiffness: 320, damping: 32 }}
      >
        {/* Header */}
        <div className="flex-shrink-0 bg-white dark:bg-slate-800 border-b border-slate-100 dark:border-slate-700 shadow-sm">
          <div className="flex items-center gap-3 px-4 py-3.5">
            <button
              type="button"
              onClick={onBack}
              aria-label={L.back}
              className="w-11 h-11 rounded-xl bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 flex items-center justify-center active:scale-90 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {dir === 'rtl' ? (
                <ChevronRight size={20} className="text-slate-700 dark:text-slate-300" />
              ) : (
                <ChevronLeft size={20} className="text-slate-700 dark:text-slate-300" />
              )}
            </button>
            <p
              className="text-slate-900 dark:text-white"
              style={{ fontSize: '16px', fontWeight: 800 }}
            >
              {L.title}
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4" style={{ scrollbarWidth: 'none' }}>
          {user && (
            <AsyncBoundary>
              <AccountSignInSettings />
            </AsyncBoundary>
          )}
          {/* ── Appearance ── */}
          <Section title={L.appearance}>
            <SettingsToggle
              enabled={darkMode}
              onChange={toggleDarkMode}
              label={L.darkMode}
              sub={L.darkModeSub}
            />
            {/* Language row – inline toggle */}
            <div className="flex items-center justify-between px-4 py-3.5">
              <div className="me-4">
                <p
                  className="text-slate-800 dark:text-slate-100"
                  style={{ fontSize: '14px', fontWeight: 500 }}
                >
                  {L.language}
                </p>
                <p
                  className="text-slate-400 dark:text-slate-500 mt-0.5"
                  style={{ fontSize: '11px' }}
                >
                  {L.langSub}
                </p>
              </div>
              <LangToggle />
            </div>
            {children}
          </Section>

          {/* ── Notifications ── */}
          {/* R17-B (B-8): these used to be four switches that changed only
              this screen's memory — push and SMS even started "on" — while
              no push, email or SMS channel exists and no preference is
              stored. A switch that saves nothing is a promise the app does
              not keep, so the section now says what is true. Choosing
              channels needs a product decision first (r17/
              R17_B_NOTIFICATION_POLICY.md). */}
          <Section title={L.notifications}>
            <div className="py-3.5 px-4" data-testid="settings-notifications-info">
              <p
                className="text-slate-800 dark:text-slate-100"
                style={{ fontSize: '14px', fontWeight: 500 }}
              >
                {L.inApp}
              </p>
              <p className="text-slate-500 dark:text-slate-400 mt-0.5" style={{ fontSize: '12px' }}>
                {L.inAppSub}
              </p>
              <p className="text-slate-500 dark:text-slate-400 mt-2" style={{ fontSize: '12px' }}>
                {L.channelsUnavailable}
              </p>
            </div>
          </Section>

          {/* Privacy toggles (location, usage data), the version literal and
              "rate the app" stay removed: nothing stored or enforced them.
              K02 — the legal rows are back because they now have real,
              public destinations. */}
          <Section title={L.legal}>
            {(['terms', 'privacy', 'operator', 'contact'] as LegalPageId[]).map((id) => (
              <Link
                key={id}
                to={legalPath(id)}
                className="flex min-h-12 items-center justify-between px-4 py-3 text-slate-800 dark:text-slate-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
                style={{ fontSize: '14px', fontWeight: 500 }}
              >
                {LEGAL_PAGES[id][lang === 'ar' ? 'ar' : 'en'].title}
                {dir === 'rtl' ? (
                  <ChevronLeft size={18} aria-hidden="true" className="text-slate-400" />
                ) : (
                  <ChevronRight size={18} aria-hidden="true" className="text-slate-400" />
                )}
              </Link>
            ))}
          </Section>

          {/* ── Sign Out ── */}
          <button
            onClick={() => setSignOutModal(true)}
            className="w-full flex items-center justify-center gap-2.5 py-4 bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800 rounded-3xl mb-6 active:bg-red-100 dark:active:bg-red-900/30 transition-all"
          >
            <LogOut size={18} className="text-red-500" />
            <span
              className="text-red-600 dark:text-red-400"
              style={{ fontSize: '15px', fontWeight: 700 }}
            >
              {L.signOut}
            </span>
          </button>
        </div>
      </motion.div>

      {/* Sign-out confirmation modal */}
      <AnimatePresence>
        {signOutModal && (
          <>
            <motion.div
              className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm z-30"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSignOutModal(false)}
            />
            <motion.div
              className="absolute bottom-0 start-0 end-0 bg-white dark:bg-slate-800 rounded-t-3xl p-6 z-40"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            >
              <div className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-600 mx-auto mb-5" />
              <div className="flex flex-col items-center text-center gap-3 mb-6">
                <div className="w-14 h-14 rounded-2xl bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
                  <AlertTriangle size={28} className="text-red-500" />
                </div>
                <p
                  className="text-slate-900 dark:text-white"
                  style={{ fontSize: '18px', fontWeight: 800 }}
                >
                  {L.signOut}
                </p>
                <p className="text-slate-400 dark:text-slate-500" style={{ fontSize: '13px' }}>
                  {L.signOutQ}
                </p>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setSignOutModal(false)}
                  className="flex-1 py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 active:bg-slate-200 transition-all"
                  style={{ fontSize: '15px', fontWeight: 700 }}
                >
                  {L.cancel}
                </button>
                <button
                  onClick={async () => {
                    await logout();
                    setSignOutModal(false);
                    navigate('/login');
                  }}
                  className="flex-1 py-3.5 rounded-2xl bg-red-500 text-white active:bg-red-600 transition-all shadow-md shadow-red-200 dark:shadow-none"
                  style={{ fontSize: '15px', fontWeight: 700 }}
                >
                  {L.confirm}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
