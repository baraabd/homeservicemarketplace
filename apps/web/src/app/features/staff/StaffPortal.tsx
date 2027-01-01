import { lazy, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router';
import {
  BadgeCheck,
  ChevronDown,
  Headphones,
  FilePenLine,
  CalendarDays,
  ChartNoAxesCombined,
  ScrollText,
  WalletCards,
  Megaphone,
  Shield,
  LayoutGrid,
  Users,
  Scale,
  LogOut,
  LockKeyhole,
  Moon,
  Sun,
} from 'lucide-react';
import type {
  StaffArea,
  StaffWorkResponse,
  StaffWorkItem,
} from '@homeservicemarketplace/contracts';
import { STAFF_AREAS, validStaffRoles } from '../../../../../../packages/contracts/src/staff';
import { LanguageProvider, LangToggle, useLang } from '../../i18n/LanguageContext';
import { useAuth } from '../../../lib/auth-provider';
import { getAuthConfiguration, type OtpChannel } from '../../../lib/auth-channel';
import { extractAuthError } from '../../../lib/auth-error-code';
import { AUTH_CONFIG_QUERY_KEY } from '../../../lib/auth-policy-query';
import { AUTH_EXPERIENCES } from '../../../lib/auth-experience';
import { AuthConfigurationGate } from '../../components/auth/AuthConfigurationGate';
import { AuthConfigurationFeedback } from '../../components/auth/AuthChannelNotice';
import { LoginScreen } from '../../components/auth/AuthScreens';
import { BrandMark } from '../../components/BrandMark';
import { AsyncBoundary } from '../../AsyncBoundary';
import { isTechnicalOnlySession } from '../../../lib/technical-access';
import { isStaffSession } from '../../../lib/staff-access';
import { auditLabel } from '../../components/admin/audit-display';
import { useWork } from './staff-api';
import { nameByArea, localTime, workAction } from './staff-copy';
import { StaffRoles, AccessList, Refresh, Failure, NoRows, Waiting } from './shared';
import { Availability } from './Availability';
import { WorkFields, WorkState } from './WorkFields';
import type { Selection } from './action-input';
import './staff.css';
const StaffDisputes = lazy(() => import('./StaffDisputes'));
const WorkAction = lazy(() => import('./WorkAction'));
const icons = {
  support: Headphones,
  content: FilePenLine,
  verification: BadgeCheck,
  operations: CalendarDays,
  analytics: ChartNoAxesCombined,
  audit: ScrollText,
  finance: WalletCards,
  campaigns: Megaphone,
  security: Shield,
  catalog: LayoutGrid,
  roster: Users,
  disputes: Scale,
};
function StaffLogin() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { login, verifyOtp, resendOtp, logoutState } = useAuth();
  const client = useQueryClient();
  const refreshing = useIsFetching({ queryKey: AUTH_CONFIG_QUERY_KEY }) > 0;
  const refresh = () => client.invalidateQueries({ queryKey: AUTH_CONFIG_QUERY_KEY });

  function refreshOnRejection(error: unknown): never {
    if (extractAuthError(error).code === 'AUTH_OTP_INVALID') void refresh();
    throw error;
  }

  // A staff challenge cannot outlive an administrator's channel change. Check
  // before requesting a code, since login responses intentionally hide eligibility.
  async function requestCode(identity: string, channel: OtpChannel) {
    const policy = await client.fetchQuery({
      queryKey: AUTH_CONFIG_QUERY_KEY,
      queryFn: getAuthConfiguration,
      staleTime: 0,
      retry: false,
      networkMode: 'always',
    });
    if (channel !== policy.otpChannel || (channel === 'whatsapp' && !policy.whatsappAvailable))
      throw new Error('Staff sign-in policy changed');
    return login(channel === 'whatsapp' ? { phoneNumber: identity } : { email: identity });
  }
  return (
    <main className="st-login">
      <section>
        <div className="st-hero">
          <span className="st-kicker">
            <LockKeyhole size={16} />
            {ar ? 'الدخول بدعوة' : 'Invitation only'}
          </span>
          <h1>{ar ? 'بوابة الموظفين' : 'Staff sign-in'}</h1>
          <p>
            {ar
              ? 'استخدم بيانات العمل المسجّلة في دعوتك. تأكيد الرمز لأول مرة يعني قبول الدعوة.'
              : 'Use the work contact on your invitation. Verifying your first code accepts the invitation.'}
          </p>
        </div>
        <AuthConfigurationGate>
          {(channel, whatsappAvailable, configuration) => {
            if (configuration.status !== 'ready')
              return (
                <div className="st-pad">
                  <AuthConfigurationFeedback configuration={configuration} tone="admin" />
                </div>
              );
            const whatsapp = channel === 'whatsapp';
            return (
              <>
                <div className="st-line px-6 pt-4" role="status">
                  {whatsapp && !whatsappAvailable ? (
                    <>
                      <p className="st-fill">
                        {ar
                          ? 'التحقق عبر واتساب غير متاح مؤقتًا. أعد المحاولة أو تواصل مع المدير الرئيسي.'
                          : 'WhatsApp verification is temporarily unavailable. Retry or contact your primary administrator.'}
                      </p>
                      <Refresh busy={refreshing} onClick={refresh} />
                    </>
                  ) : (
                    <b>
                      {whatsapp
                        ? ar
                          ? 'التحقق عبر واتساب'
                          : 'Verify with WhatsApp'
                        : ar
                          ? 'التحقق عبر بريد العمل'
                          : 'Verify with work email'}
                    </b>
                  )}
                </div>
                <LoginScreen
                  key={channel}
                  embedded
                  technical="staff"
                  channel={channel}
                  whatsappAvailable={whatsappAvailable}
                  configuration={{
                    status: 'ready',
                    connectionError: configuration.connectionError,
                  }}
                  experience={AUTH_EXPERIENCES.admin}
                  onLogin={(identity) => requestCode(identity, channel)}
                  onOtpVerify={(id, code) => verifyOtp(id, code).catch(refreshOnRejection)}
                  onOtpResend={(id) => resendOtp(id).catch(refreshOnRejection)}
                  onChannelChanged={refresh}
                />
              </>
            );
          }}
        </AuthConfigurationGate>
        {logoutState === 'unconfirmed' && (
          <p role="alert" className="st-notice st-bad">
            {ar
              ? 'تعذّر تأكيد انتهاء الجلسة السابقة على الخادم.'
              : 'The server did not confirm the end of the last session.'}
          </p>
        )}
      </section>
      <Link to="/select">{ar ? 'العودة إلى بأمرك' : 'Back to BAmrak'}</Link>
    </main>
  );
}
function WorkRecord({
  item,
  area,
  open,
}: {
  item: StaffWorkItem;
  area: StaffArea;
  open: (s: Selection) => void;
}) {
  const ar = useLang().lang === 'ar';
  const event = area === 'security' || area === 'audit';
  const title = event
    ? (auditLabel(item.title, ar) ?? item.title)
    : area === 'analytics'
      ? ar
        ? 'آخر ٣٠ يومًا'
        : 'Last 30 days'
      : item.title;
  const long = area === 'content' || area === 'support';
  return (
    <li className="st-record">
      <div className="st-line">
        <div className="st-fill">
          <h3 dir="auto">{title}</h3>
          {item.subtitle && <p dir="auto">{item.subtitle}</p>}
        </div>
        <WorkState value={item.status} />
        <time dateTime={item.updatedAt}>{localTime(item.updatedAt, ar)}</time>
      </div>
      {!!item.fields.length &&
        (long ? (
          <details>
            <summary>
              {area === 'content'
                ? ar
                  ? 'عرض المسودة'
                  : 'Read draft'
                : ar
                  ? 'عرض آخر الرسائل'
                  : 'Read latest messages'}{' '}
              <ChevronDown size={16} />
            </summary>
            <WorkFields fields={item.fields} />
          </details>
        ) : (
          <WorkFields fields={item.fields} />
        ))}
      {!!item.actions.length && (
        <div className="st-line">
          {item.actions.map((action, i) => (
            <button
              type="button"
              className={i ? 'st-btn' : 'st-btn st-main'}
              key={action}
              onClick={() => open({ action, item })}
            >
              {workAction[action][ar ? 0 : 1]}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}
function WorkList({ data, refresh }: { data: StaffWorkResponse; refresh: () => void }) {
  const ar = useLang().lang === 'ar';
  const [selection, setSelection] = useState<Selection>();
  const [done, setDone] = useState(false);
  const open = (s: Selection) => {
    setDone(false);
    setSelection(s);
  };
  const close = () => setSelection(undefined);
  const current = selection?.item ? data.items.find((i) => i.id === selection.item?.id) : null;
  const stale = selection
    ? selection.item
      ? !current ||
        current.version !== selection.item.version ||
        !current.actions.includes(selection.action)
      : !data.actions.includes(selection.action)
    : false;
  return (
    <>
      {data.actions.includes('availability') && (
        <Availability available={data.available === true} onChange={refresh} />
      )}
      {data.actions
        .filter((action) => action !== 'availability')
        .map((action) => (
          <div key={action}>
            <button type="button" className="st-btn st-main" onClick={() => open({ action })}>
              {action === 'save_draft'
                ? ar
                  ? 'مسودة جديدة'
                  : 'New draft'
                : workAction[action][ar ? 0 : 1]}
            </button>
          </div>
        ))}
      {done && (
        <p className="st-notice" role="status">
          {ar ? 'تمّ الإجراء.' : 'Action completed.'}
        </p>
      )}
      {data.items.length ? (
        <ul className={'st-panel st-records st-area-' + data.area}>
          {data.items.map((item) => (
            <WorkRecord key={item.id} item={item} area={data.area} open={open} />
          ))}
        </ul>
      ) : (
        <NoRows>{ar ? 'لا توجد سجلات متاحة الآن.' : 'There are no records in this queue.'}</NoRows>
      )}
      {selection && (
        <AsyncBoundary>
          <WorkAction
            selection={selection}
            stale={stale}
            onClose={close}
            onDone={() => {
              setDone(true);
              close();
              refresh();
            }}
          />
        </AsyncBoundary>
      )}
    </>
  );
}

function Desk({ id, area, caseId }: { id: string; area?: StaffArea; caseId?: string }) {
  const ar = useLang().lang === 'ar';
  const [pages, setPages] = useState<string[]>([]);
  const query = useWork(id, area, pages.at(-1));
  const refresh = () => void query.refetch();
  if (query.isError)
    return (
      <div className="st-stack">
        <Failure error={query.error} retry={refresh} />
        <Link to="/staff" className="st-btn">
          {ar ? 'مساحة العمل' : 'My workspace'}
        </Link>
      </div>
    );
  if (!query.isSuccess) return <Waiting />;
  const data = query.data;
  return (
    <div className="st-desk">
      <aside className="st-stack">
        <nav className="st-nav" aria-label={ar ? 'مساحات العمل' : 'Workspaces'}>
          {data.areas.map((key) => {
            const Icon = icons[key];
            return (
              <Link
                key={key}
                className="st-btn"
                to={'/staff/' + key}
                aria-current={key === data.area ? 'page' : undefined}
              >
                <Icon size={18} />
                {nameByArea[key][ar ? 0 : 1]}
              </Link>
            );
          })}
        </nav>
        <details className="st-inset">
          <summary>{ar ? 'صلاحياتي' : 'My access'}</summary>
          <StaffRoles roles={data.roles} />
          <AccessList grants={data.permissions} />
        </details>
      </aside>
      <section className="st-stack">
        <div className="st-line">
          <h1 className="st-fill">{nameByArea[data.area][ar ? 0 : 1]}</h1>
          {data.area !== 'disputes' && <Refresh busy={query.isFetching} onClick={refresh} />}
        </div>
        {data.area === 'disputes' ? (
          <AsyncBoundary>
            <StaffDisputes caseId={caseId} />
          </AsyncBoundary>
        ) : (
          <>
            <WorkList data={data} refresh={refresh} />
            {(!!pages.length || data.nextCursor) && (
              <div className="st-line">
                <button
                  type="button"
                  className="st-btn"
                  disabled={!pages.length}
                  onClick={() => setPages(pages.slice(0, -1))}
                >
                  {ar ? 'السابق' : 'Previous'}
                </button>
                <b>{pages.length + 1}</b>
                <button
                  type="button"
                  className="st-btn"
                  disabled={!data.nextCursor}
                  onClick={() => {
                    if (data.nextCursor) setPages([...pages, data.nextCursor]);
                  }}
                >
                  {ar ? 'التالي' : 'Next'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Portal() {
  const { user, isLoading, isDegraded, logout, logoutState } = useAuth();
  const { lang, dir, darkMode, toggleDarkMode } = useLang();
  const ar = lang === 'ar';
  const path = useParams()['*'] || '';
  const [area, caseId, ...extra] = path.split('/');
  const known = STAFF_AREAS.find((key) => key === area);
  const valid =
    (!area || known) &&
    (!caseId || (known === 'disputes' && /^[a-zA-Z0-9_-]{1,128}$/.test(caseId))) &&
    !extra.length;
  const signed =
    !!user &&
    isStaffSession(user.roles) &&
    validStaffRoles(user.roles) &&
    user.status === 'ACTIVE' &&
    !isDegraded;
  if (isLoading || logoutState === 'pending') return <Waiting />;
  if (!isStaffSession(user?.roles) && isTechnicalOnlySession(user?.roles))
    return <Navigate to="/technical/incidents" replace />;
  return (
    <div
      dir={dir}
      lang={lang}
      className={'staff-ui st-portal' + (darkMode && user ? ' staff-dark' : '')}
    >
      <header className="st-toolbar">
        <div className="st-line">
          <BrandMark status />
          <div className="st-fill">
            <b>{ar ? 'بأمرك · فريق العمل' : 'BAmrak · Staff'}</b>
            {user && (
              <p dir="auto">
                {user.firstName} {user.lastName}
              </p>
            )}
          </div>
          {signed && (
            <button
              type="button"
              className="st-btn st-icon"
              aria-label={ar ? 'تبديل المظهر' : 'Toggle theme'}
              onClick={toggleDarkMode}
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          )}
          <LangToggle />
          {user && (
            <button className="st-btn" type="button" onClick={() => void logout()}>
              <LogOut size={15} />
              {ar ? 'خروج' : 'Sign out'}
            </button>
          )}
        </div>
      </header>
      {!user ? (
        <StaffLogin />
      ) : (
        <main className="st-work">
          {!signed || !valid ? (
            <div className="st-panel st-pad st-stack">
              <h1>{ar ? 'هذه المساحة غير متاحة' : 'Workspace unavailable'}</h1>
              <p>
                {ar
                  ? 'تحقّق من الحساب والمسار أو اطلب من المسؤول مراجعة صلاحيتك.'
                  : 'Check your account and the address, or ask your administrator to review access.'}
              </p>
              <Link className="st-btn" to={signed ? '/staff' : '/select'}>
                {ar ? 'رجوع' : 'Back'}
              </Link>
            </div>
          ) : (
            <Desk
              key={user.id + ':' + user.roles.join(',') + ':' + path}
              id={user.id}
              area={known}
              caseId={caseId}
            />
          )}
        </main>
      )}
    </div>
  );
}
export default function StaffPortal() {
  return (
    <LanguageProvider fallback="ar">
      <Portal />
    </LanguageProvider>
  );
}
