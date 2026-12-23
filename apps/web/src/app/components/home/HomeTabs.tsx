import { Briefcase, Home, LockKeyhole, MessageCircle, User } from 'lucide-react';
import { motion } from 'motion/react';
import { useNavigate } from 'react-router';
import { setIntendedApp } from '../../../lib/intended-app';
import { useLang } from '../../i18n/LanguageContext';
import { TAB_PATHS } from './home-paths';

export function HomeTabs({
  activeTab,
  unreadMessages = 0,
  guest = false,
  onHome,
}: {
  activeTab: string;
  unreadMessages?: number;
  guest?: boolean;
  onHome?: () => void;
}) {
  const { t, lang } = useLang();
  const navigate = useNavigate();
  const NAV_TABS = [
    { id: 'home', labelKey: 'home', Icon: Home, badge: 0 },
    { id: 'bookings', labelKey: 'bookings', Icon: Briefcase, badge: 0 },
    // R12 — unread messages as the server counts them, not a constant.
    { id: 'messages', labelKey: 'chat', Icon: MessageCircle, badge: unreadMessages },
    { id: 'profile', labelKey: 'profile', Icon: User, badge: 0 },
  ];

  return (
    <nav className="flex-shrink-0 bg-white dark:bg-slate-800 border-t border-slate-100 dark:border-slate-700 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] z-20">
      <div className="flex items-center justify-around px-2 pt-2 pb-3">
        {NAV_TABS.map(({ id, labelKey, Icon, badge }) => {
          const active = activeTab === id;
          const foreground = active
            ? 'text-amber-700 dark:text-amber-300'
            : 'text-slate-600 dark:text-slate-300';
          return (
            <motion.button
              key={id}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                if (!guest) return navigate(TAB_PATHS[id]);
                if (id === 'home') return onHome?.();
                setIntendedApp('seeker');
                navigate('/login', { state: { app: 'seeker', returnTo: TAB_PATHS[id] } });
              }}
              whileTap={{ scale: 0.88 }}
              className="relative flex flex-col items-center gap-1 px-4 py-1.5 rounded-2xl transition-all duration-150 min-w-[60px]"
            >
              {active && (
                <motion.div
                  layoutId="nav-pill"
                  className="absolute inset-0 bg-amber-50 dark:bg-amber-900/20 rounded-2xl"
                  transition={{ type: 'spring', stiffness: 400, damping: 35 }}
                />
              )}
              {guest && id !== 'home' && (
                <span className="absolute top-0 end-2 text-slate-500 dark:text-slate-300">
                  <LockKeyhole size={12} aria-hidden />
                  <span className="sr-only">
                    {lang === 'ar' ? 'يتطلب تسجيل الدخول' : 'Sign in required'}
                  </span>
                </span>
              )}
              {badge > 0 && !active && (
                <span
                  className="absolute top-0 end-2 w-4 h-4 rounded-full bg-red-500 text-white flex items-center justify-center z-10"
                  style={{ fontSize: '8px', fontWeight: 700 }}
                >
                  {badge}
                </span>
              )}
              <Icon size={22} className={`relative transition-colors z-10 ${foreground}`} />
              <span
                className={`relative z-10 transition-colors ${foreground}`}
                style={{
                  fontSize: '10px',
                  fontWeight: active ? 700 : 500,
                }}
              >
                {t(labelKey)}
              </span>
            </motion.button>
          );
        })}
      </div>
    </nav>
  );
}
