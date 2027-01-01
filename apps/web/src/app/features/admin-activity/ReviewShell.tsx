import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router';
import {
  ChartNoAxesCombined,
  ChevronLeft,
  LogOut,
  CircleHelp,
  ClipboardList,
  Database,
  HandCoins,
  History,
  LifeBuoy,
  Menu,
  MessagesSquare,
  Moon,
  Scale,
  ShieldCheck,
  Sun,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAdminSignOut } from '../../components/admin/useAdminSignOut';
import { useAuth } from '@/lib/auth-provider';
import { isPrimaryAdmin } from '@/lib/admin/primary-admin';
import { useLang } from '../../i18n/LanguageContext';
import { areaLabel, recordTitle } from './activity-labels';
import { areaPath, useActivityNavigation, type ActivityArea } from './navigation';
import { useDetail } from './detail/detail-data';
import { Modal } from './primitives';
import mark from './mark.svg';

const platform: [ActivityArea, LucideIcon][] = [
  ['users', UsersRound],
  ['requests', ClipboardList],
  ['bids', HandCoins],
  ['chats', MessagesSquare],
  ['cases', Scale],
];
const reports: [ActivityArea, LucideIcon][] = [
  ['analytics', ChartNoAxesCombined],
  ['audit', History],
];
export function ReviewShell({ children }: { children: ReactNode }) {
  const { ar, lang, summary } = useDetail();
  const { user } = useAuth();
  const { signOut, signingOut, signOutError } = useAdminSignOut();
  const signOutLabel = ar ? 'تسجيل الخروج' : 'Sign out';
  const { toggleLang } = useLang();
  const { area, userId, detail } = useActivityNavigation();
  const location = useLocation();
  const navigate = useNavigate();
  const [compact, setCompact] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [dark, setDark] = useState(true);
  const [dialog, setDialog] = useState<'guide' | 'access'>();
  const menu = useRef<HTMLButtonElement>(null);
  const closeMenu = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const navType = useNavigationType();
  const view = (detail?.kind ?? area) + '/' + (detail?.id ?? userId ?? '');
  const previous = useRef<{ view: string; key: string } | null>(null);
  const title = recordTitle(area, userId, detail?.kind)[lang];
  const dashboard = ar ? 'لوحة الإدارة' : 'Dashboard';
  const guide = ar ? 'دليل المراجعة' : 'Review guide';
  const permissions = ar ? 'صلاحيات الاطلاع' : 'Review permissions';
  const closeLabel = ar ? 'إغلاق القائمة' : 'Close menu';
  const audit = areaLabel.audit[lang];
  const theme = dark ? (ar ? 'الوضع الفاتح' : 'Light mode') : ar ? 'الوضع الداكن' : 'Dark mode';
  function close() {
    setMobile(false);
    menu.current?.focus();
  }
  useEffect(() => {
    if (!mobile) return;
    closeMenu.current?.focus();
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') close();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [mobile]);
  useLayoutEffect(() => {
    const node = content.current;
    const history = positions.current;
    const key = location.key;
    // Profile and request tabs replace the current URL. The active tab owns
    // keyboard focus, and switching panels should not scroll back to the title.
    const keepPosition = navType === 'REPLACE' && previous.current?.view === view;
    if (navType === 'REPLACE' && previous.current) history.delete(previous.current.key);
    previous.current = { view, key };
    const top = navType === 'POP' ? (history.get(key) ?? 0) : 0;
    if (!keepPosition) node?.focus({ preventScroll: true });
    let current = keepPosition ? window.scrollY : top;
    const restore = () => {
      if (window.scrollY !== top) window.scrollTo(0, top);
    };
    if (!keepPosition) restore();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (document.documentElement.scrollHeight >= top + window.innerHeight) {
              restore();
              observer?.disconnect();
            }
          });
    if (node && top) observer?.observe(node);
    function remember() {
      current = window.scrollY;
    }
    window.addEventListener('scroll', remember, { passive: true });
    return () => {
      history.set(key, current);
      observer?.disconnect();
      window.removeEventListener('scroll', remember);
    };
  }, [location.key, navType, view]);

  function links(items: typeof platform) {
    return items.map(([id, Icon]) => {
      if ((id === 'cases' && !summary.canReadCases) || (id === 'audit' && !summary.canReadAudit))
        return null;
      const label =
        id === 'requests' ? (ar ? 'جميع الطلبات' : 'All requests') : areaLabel[id][lang];
      const active = (area === 'drafts' ? 'requests' : area) === id;
      return (
        <Link
          key={id}
          data-testid={'section-nav-' + id}
          title={label}
          aria-label={label}
          className={'btn navbtn ' + (active ? 'active' : '')}
          aria-current={active ? 'page' : undefined}
          onClick={() => setMobile(false)}
          to={areaPath(id)}
        >
          <Icon size={20} />
          <span>{label}</span>
          {id === 'cases' && !!summary.openCases && <em>{summary.openCases}</em>}
        </Link>
      );
    });
  }
  function show(target: typeof dialog) {
    setMobile(false);
    setDialog(target);
  }
  const access = [
    [ar ? 'المراسلات' : 'Messages', summary.canReadMessages],
    [ar ? 'المسودات' : 'Drafts', summary.canReadDrafts],
    [areaLabel.cases[lang], summary.canReadCases],
    [audit, summary.canReadAudit],
  ] as const;
  return (
    <section
      className={
        'review-desk ' +
        (dark ? 'dark ' : '') +
        (mobile ? 'menu ' : '') +
        (compact ? 'compact' : '')
      }
      dir={ar ? 'rtl' : 'ltr'}
      lang={lang}
    >
      <button
        type="button"
        className="scrim"
        aria-label={closeLabel}
        onClick={close}
        tabIndex={-1}
      />
      <aside id="rail">
        <div className="brand">
          <button
            type="button"
            onClick={() => navigate('/admin')}
            aria-label={ar ? 'لوحة التحكم' : 'Dashboard'}
          >
            <img src={mark} width={44} height={44} alt="" />
          </button>
          <div>
            <strong>{ar ? 'بأمرك' : 'BAmrak'}</strong>
            <small>{dashboard}</small>
          </div>
          <button
            className="btn only mobile"
            type="button"
            aria-label={closeLabel}
            onClick={close}
            ref={closeMenu}
          >
            <X size={18} />
          </button>
        </div>
        <nav aria-label={ar ? 'التنقل الرئيسي' : 'Main navigation'}>
          <p>{ar ? 'إدارة المنصة' : 'Platform'}</p>
          {links(platform)}
          <Link
            className="btn navbtn"
            to="/admin/support"
            title={ar ? 'الدعم والنزاعات' : 'Support & disputes'}
          >
            <LifeBuoy size={20} />
            <span>{ar ? 'الدعم والنزاعات' : 'Support & disputes'}</span>
          </Link>
          <div className="rule" />
          <p>{ar ? 'التقارير والرقابة' : 'Reports and oversight'}</p>
          {links(reports)}
        </nav>
        <div className="railbottom">
          <button
            type="button"
            className="btn navbtn"
            aria-label={guide}
            onClick={() => show('guide')}
          >
            <CircleHelp size={20} />
            <span>{guide}</span>
          </button>
          <div className="operator-row">
            <button
              type="button"
              className="operator"
              title={permissions}
              aria-label={permissions}
              onClick={() => show('access')}
            >
              <span className="opicon">
                <ShieldCheck size={22} />
              </span>
              <span className="stack">
                <b>
                  {isPrimaryAdmin(user)
                    ? ar
                      ? 'المسؤول الرئيسي'
                      : 'Primary admin'
                    : ar
                      ? 'مراجع المنصة'
                      : 'Reviewer'}
                </b>
                <small>{permissions}</small>
              </span>
            </button>
            <button
              type="button"
              className="btn only plain sign-out"
              aria-label={signOutLabel}
              title={signOutLabel}
              disabled={signingOut}
              aria-busy={signingOut}
              onClick={() => void signOut()}
            >
              <LogOut size={18} />
            </button>
          </div>
          {signOutError && (
            <p role="alert">
              {ar ? 'تعذر تسجيل الخروج. حاول مجدداً.' : 'Could not sign out. Please try again.'}
            </p>
          )}
        </div>
      </aside>
      <div
        className="frame"
        ref={(node) => {
          if (node) node.inert = mobile;
        }}
      >
        <header>
          <div className="flex crumb">
            <button
              type="button"
              ref={menu}
              className="btn only plain"
              aria-controls="rail"
              aria-label={ar ? 'فتح القائمة' : 'Open navigation'}
              onClick={() => {
                if (window.matchMedia('(max-width: 1023px)').matches) setMobile(true);
                else setCompact(!compact);
              }}
            >
              <Menu size={18} />
            </button>
            <span className="divider" />
            <Link className="parent" to="/admin">
              {dashboard}
            </Link>
            <ChevronLeft size={15} />
            <strong>{title}</strong>
          </div>
          <div className="flex utils">
            <button type="button" className="btn demo" onClick={() => show('access')}>
              <Database size={16} />
              {ar ? 'بيانات مباشرة' : 'Live data'}
            </button>
            <span className="divider" />
            <button
              type="button"
              className="btn only plain"
              title={theme}
              aria-label={theme}
              onClick={() => setDark(!dark)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            {summary.canReadAudit && (
              <button
                type="button"
                className="btn only plain"
                aria-label={audit}
                title={audit}
                onClick={() => navigate(areaPath('audit'))}
              >
                <History size={18} />
              </button>
            )}
          </div>
        </header>
        <div id="main" tabIndex={-1} ref={content}>
          <div className="content">
            <div id="view">{children}</div>
          </div>
        </div>
      </div>
      {dialog && (
        <Modal title={dialog === 'access' ? permissions : guide} onClose={() => show(undefined)}>
          {dialog === 'guide' ? (
            <>
              <p>
                {ar
                  ? 'اختر حسابًا لعرض طلباته وعروضه. افتح خريطة الطلب لمقارنة المهنيين وتتبع الحجز والنزاع. استخدم Ctrl K للوصول إلى طلب برقمه.'
                  : 'Open a profile to inspect requests and bids. Follow the request map to the booking and dispute. Use Ctrl K to look up a request.'}
              </p>
              <p className="formsub">
                {ar
                  ? 'المراسلات والمسودات للقراءة فقط بإذن مؤقت. يُسجَّل سبب الاطلاع قبل عرض المحتوى. تُحفظ عمليات البحث في ذاكرة الصفحة فقط.'
                  : 'Private content requires a temporary, logged, read-only grant. Searches only persist in this page.'}
              </p>
            </>
          ) : (
            <>
              <p className="formsub">
                {ar
                  ? 'تُفحص الصلاحيات على الخادم عند كل طلب.'
                  : 'The server verifies access on every request.'}
              </p>
              {access.map(([label, enabled]) => (
                <div key={label} className="between">
                  <b>{label}</b>
                  <span className={'pill ' + (enabled ? 'green' : 'gray')}>
                    {enabled ? (ar ? 'متاح' : 'Allowed') : ar ? 'مقيّد' : 'Restricted'}
                  </span>
                </div>
              ))}
              {isPrimaryAdmin(user) && (
                <Link className="btn" to="/admin/settings/technical-team">
                  {ar ? 'حسابات الفريق التقني' : 'Technical team accounts'}
                </Link>
              )}
            </>
          )}
          <div className="modalfoot">
            <Link to="/admin" className="btn">
              {dashboard}
            </Link>
            <button
              type="button"
              className="btn"
              onClick={() => {
                toggleLang();
                show(undefined);
              }}
            >
              {ar ? 'English' : 'العربية'}
            </button>
            <button type="button" className="btn primary" onClick={() => show(undefined)}>
              {ar ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
