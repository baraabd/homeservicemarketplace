import { useState } from 'react';
import { Link } from 'react-router';
import {
  UsersRound,
  LockKeyhole,
  Copy,
  ListChecks,
  History,
  Monitor,
  Phone,
  Search,
  UserRoundPlus,
  SlidersHorizontal,
  ShieldCheck,
} from 'lucide-react';
import type { StaffDirectory, StaffMember } from '@homeservicemarketplace/contracts';
import { STAFF_GRANTS, STAFF_ROLES } from '../../../../../../packages/contracts/src/staff';
import { isPrimaryAdmin } from '../../../lib/admin/primary-admin';
import { useAuth } from '../../../lib/auth-provider';
import { toE164Phone } from '../../../lib/phone-identity';
import { normalizeDecimalDigits } from '../../../lib/normalize-decimal-digits';
import { useLang } from '../../i18n/LanguageContext';
import { useTeam } from './staff-api';
import { localTime, nameByRole, nameByAction, nameByStatus, permissionName } from './staff-copy';
import { AccessList, StaffRoles, Waiting, NoRows, Refresh, Failure } from './shared';
import { ContactSummary } from './TeamContacts';
import TeamDecision, { type TeamIntent } from './TeamDecision';
import './staff.css';

const sections = [
  ['directory', 'الموظفون', 'Employees', UsersRound],
  ['grants', 'مصفوفة الصلاحيات', 'Permissions', ListChecks],
  ['sessions', 'الجلسات', 'Sessions', Monitor],
  ['audit', 'سجل القرارات', 'Decision log', History],
] as const;
type Section = (typeof sections)[number][0];
const fullName = (member: StaffMember) => [member.firstName, member.lastName].join(' ');
function PortalLink() {
  const ar = useLang().lang === 'ar';
  const link = new URL('/staff', window.location.origin).href;
  const [result, setResult] = useState<'manual' | 'copied'>();
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setResult('copied');
    } catch {
      setResult('manual');
    }
  }
  return (
    <div className="st-line st-note">
      <div className="st-fill">
        <b>{ar ? 'رابط دخول الموظفين' : 'Staff sign-in link'}</b>
        <p>
          {ar
            ? 'شارك الرابط مع الموظف ليطلب رمز التحقق قبل انتهاء الدعوة.'
            : 'Share this link so the employee can request a code before the invitation expires.'}
        </p>
        <bdi dir="ltr" className="select-all">
          {link}
        </bdi>
      </div>
      <button className="st-btn" onClick={() => void copy()}>
        <Copy size={16} />
        {ar ? 'نسخ الرابط' : 'Copy link'}
      </button>
      {result && (
        <span role="status">
          {result === 'copied'
            ? ar
              ? 'تم النسخ'
              : 'Copied'
            : ar
              ? 'حدّد الرابط وانسخه يدويًا.'
              : 'Select the link and copy it manually.'}
        </span>
      )}
    </div>
  );
}
function DirectoryRow({
  member,
  open,
  sessions,
  channel,
}: {
  member: StaffMember;
  open: (intent: TeamIntent) => void;
  sessions: boolean;
  channel: StaffDirectory['otpChannel'];
}) {
  const ar = useLang().lang === 'ar';
  const active = member.status !== 'SUSPENDED';
  const actions: Exclude<TeamIntent['action'], 'invite'>[] = sessions
    ? ['revoke_sessions']
    : [
        ...(!member.phoneNumber ? ['add_phone' as const] : []),
        'roles',
        ...(!member.acceptedAt && active ? ['renew_invite' as const] : []),
        active ? 'suspend' : 'restore',
      ];
  return (
    <li className="st-user">
      <div className="st-line">
        <span aria-hidden className="st-avatar">
          {member.firstName.charAt(0)}
          {member.lastName.charAt(0)}
        </span>
        <div className="st-fill">
          <h3>
            <bdi>{fullName(member)}</bdi>
          </h3>
          <ContactSummary email={member.email} phoneNumber={member.phoneNumber} channel={channel} />
        </div>
        <span className={'st-pill status-' + member.status}>
          {nameByStatus[member.status][ar ? 0 : 1]}
        </span>
      </div>
      <StaffRoles roles={member.roles} />
      <p>
        {ar ? 'الجلسات النشطة' : 'Active sessions'} <strong>{member.activeSessions}</strong> ·{' '}
        {ar ? 'الوصول' : 'Access'} <bdi>{localTime(member.expiresAt, ar)}</bdi>
      </p>
      {!member.acceptedAt && (
        <p>
          {ar ? 'انتهاء الدعوة' : 'Invitation expires'}{' '}
          <bdi>{localTime(member.invitationExpiresAt, ar)}</bdi>
        </p>
      )}
      <div className="st-line">
        {actions.map((action) => (
          <button
            type="button"
            className="st-btn"
            key={action}
            onClick={() => open({ action, member })}
          >
            {action === 'roles' ? (
              <SlidersHorizontal size={15} />
            ) : action === 'add_phone' ? (
              <Phone size={15} />
            ) : action === 'renew_invite' ? (
              <UserRoundPlus size={15} />
            ) : (
              <LockKeyhole size={15} />
            )}
            {nameByAction[action][ar ? 0 : 1]}
          </button>
        ))}
      </div>
    </li>
  );
}
function SectionContent({
  data,
  section,
  open,
  ownerId,
}: {
  data: StaffDirectory;
  section: Section;
  open: (i: TeamIntent) => void;
  ownerId: string;
}) {
  const ar = useLang().lang === 'ar';
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState('');
  const term = normalizeDecimalDigits(filter.trim().toLowerCase());
  const phoneTerm = toE164Phone('SY', term);
  const matches = (...parts: string[]) =>
    normalizeDecimalDigits(parts.join(' ').toLowerCase()).includes(term);
  const members = data.members.filter(
    (m) =>
      m.id !== ownerId &&
      (section === 'sessions' ? m.activeSessions > 0 : !status || m.status === status) &&
      ((phoneTerm && m.phoneNumber?.startsWith(phoneTerm)) ||
        matches(
          fullName(m),
          m.email,
          m.phoneNumber ?? '',
          ...m.roles.flatMap((r) => nameByRole[r] ?? [r]),
        )),
  );
  const roles = STAFF_ROLES.filter((r) =>
    matches(r, ...nameByRole[r], ...STAFF_GRANTS[r].flatMap((p) => [p, permissionName(p, ar)])),
  );
  const who = (id: string | null) => {
    if (id === ownerId) return ar ? 'المسؤول الرئيسي' : 'Primary administrator';
    const m = data.members.find((m) => m.id === id);
    return m ? fullName(m) : id ? (ar ? 'حساب آخر' : 'Other account') : ar ? 'النظام' : 'System';
  };
  const events = data.audit.filter((e) =>
    matches(who(e.actorId), who(e.targetId), e.action, e.reason ?? ''),
  );
  return (
    <section className="st-panel">
      <div className="st-line st-tools">
        <label className="st-search">
          <Search size={18} />
          <input
            aria-label={ar ? 'بحث' : 'Search'}
            type="search"
            dir="auto"
            placeholder={ar ? 'ابحث في هذه القائمة' : 'Search this list'}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        {section === 'directory' && (
          <select
            aria-label={ar ? 'حالة العضوية' : 'Membership status'}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{ar ? 'كل الحالات' : 'All statuses'}</option>
            {Object.entries(nameByStatus).map(([v, pair]) => (
              <option key={v} value={v}>
                {pair[ar ? 0 : 1]}
              </option>
            ))}
          </select>
        )}
      </div>
      {section === 'grants' ? (
        <>
          <p className="st-pad">
            {ar
              ? 'اختر دورًا لمراجعة مفاتيحه. أدوار النزاعات إضافية للدعم أو العمليات. يتطلب الاطلاع على الأدلة نطاق نزاعات.'
              : 'Open a role to see its permissions. Dispute access extends support or operations. Evidence requires a dispute scope.'}
          </p>
          {roles.length ? (
            <div className="st-matrix">
              {roles.map((role) => (
                <details key={role}>
                  <summary>
                    {nameByRole[role][ar ? 0 : 1]} <small>({STAFF_GRANTS[role].length})</small>
                  </summary>
                  <bdi dir="ltr">{role}</bdi>
                  <AccessList grants={STAFF_GRANTS[role]} />
                </details>
              ))}
            </div>
          ) : (
            <NoRows>{ar ? 'لا توجد نتائج' : 'No matches'}</NoRows>
          )}
        </>
      ) : section === 'audit' ? (
        events.length ? (
          <ol>
            {events.map((e) => (
              <li className="st-event" key={e.id}>
                <div className="st-line">
                  <strong>
                    {e.action === 'accept_invite'
                      ? ar
                        ? 'قبول الدعوة'
                        : 'Invitation accepted'
                      : (nameByAction[e.action as keyof typeof nameByAction]?.[ar ? 0 : 1] ??
                        e.action)}
                  </strong>
                  <time dateTime={e.createdAt}>{localTime(e.createdAt, ar)}</time>
                </div>
                <span>
                  {ar ? 'صاحب القرار' : 'Actor'} <bdi>{who(e.actorId)}</bdi> ·{' '}
                  {ar ? 'الحساب' : 'Account'} <bdi>{who(e.targetId)}</bdi>
                </span>
                {e.reason && <p dir="auto">{e.reason}</p>}
              </li>
            ))}
          </ol>
        ) : (
          <NoRows>{ar ? 'لا توجد قرارات مطابقة' : 'No matching decisions'}</NoRows>
        )
      ) : members.length ? (
        <ul className="st-members">
          {members.map((m) => (
            <DirectoryRow
              member={m}
              key={m.id}
              channel={data.otpChannel}
              open={open}
              sessions={section === 'sessions'}
            />
          ))}
        </ul>
      ) : (
        <NoRows>
          {section === 'sessions'
            ? ar
              ? 'لا توجد جلسات نشطة مطابقة'
              : 'No matching active sessions'
            : ar
              ? 'لا يوجد موظفون مطابقون'
              : 'No matching employees'}
        </NoRows>
      )}
    </section>
  );
}

function Directory({ id }: { id: string }) {
  const ar = useLang().lang === 'ar';
  const [section, setSection] = useState<Section>('directory');
  const [intent, setIntent] = useState<TeamIntent>();
  const [done, setDone] = useState<StaffMember>();
  const list = useTeam(id);
  const data = list.isSuccess ? list.data : null;
  const active = data?.members.filter((m) => m.status === 'ACTIVE').length;
  const sessions = data?.members.reduce((n, m) => n + m.activeSessions, 0);
  const invitations = data?.members.filter((m) => m.status === 'INVITED').length;
  function open(next: TeamIntent) {
    if (next.member?.id === id) return;
    setIntent(next);
    setDone(undefined);
  }
  return (
    <div className="staff-ui st-stack">
      <header className="st-hero">
        <div className="st-line">
          <div className="st-fill">
            <span className="st-kicker">
              <ShieldCheck size={18} />
              {ar ? 'حساب المسؤول الرئيسي محمي' : 'Primary administrator protected'}
            </span>
            <h2>{ar ? 'فريق العمل' : 'Your team'}</h2>
            <p>
              {ar
                ? 'أدر حسابات الموظفين دون منحهم صلاحيات الإدارة العامة.'
                : 'Manage dedicated staff accounts without granting administrator access.'}
            </p>
          </div>
          {data && (
            <button className="st-btn st-main" onClick={() => open({ action: 'invite' })}>
              <UserRoundPlus size={18} />
              {ar ? 'دعوة موظف' : 'Invite employee'}
            </button>
          )}
        </div>
        {data && (
          <dl className="st-stats">
            <div>
              <dt>{ar ? 'نشطون' : 'Active'}</dt>
              <dd>{active}</dd>
            </div>
            <div>
              <dt>{ar ? 'دعوات معلّقة' : 'Invitations'}</dt>
              <dd>{invitations}</dd>
            </div>
            <div>
              <dt>{ar ? 'جلسات نشطة' : 'Sessions'}</dt>
              <dd>{sessions}</dd>
            </div>
          </dl>
        )}
      </header>
      {data && done && (
        <div role="status" className="st-notice">
          {ar ? 'حُفظ القرار للحساب' : 'Decision recorded for'} <bdi>{done.email}</bdi>
        </div>
      )}
      {list.isPending ? (
        <Waiting />
      ) : list.isError ? (
        <Failure error={list.error} retry={() => void list.refetch()} />
      ) : null}
      {data && (
        <>
          <div className="st-line">
            <nav className="st-nav" aria-label={ar ? 'إدارة الفريق' : 'Team management'}>
              {sections.map(([key, arabic, english, Icon]) => (
                <button
                  type="button"
                  className="st-btn"
                  key={key}
                  aria-pressed={section === key}
                  onClick={() => setSection(key)}
                >
                  <Icon size={17} />
                  {ar ? arabic : english}
                </button>
              ))}
            </nav>
            <Refresh busy={list.isFetching} onClick={() => void list.refetch()} />
          </div>
          <SectionContent key={section} section={section} data={data} ownerId={id} open={open} />
          {(section === 'directory' || !!done) && <PortalLink />}
          <div className="st-line">
            <Link className="st-btn" to="/admin/users">
              {ar ? 'إدارة حسابات المنصة' : 'Platform accounts'}
            </Link>
            <Link className="st-btn" to="/admin/settings/technical-team">
              {ar ? 'الفريق التقني' : 'Technical team'}
            </Link>
          </div>
          {intent && (
            <TeamDecision
              intent={intent}
              directory={data}
              refresh={() => void list.refetch()}
              onClose={() => setIntent(undefined)}
              onDone={(member) => {
                setDone(member);
                setIntent(undefined);
                void list.refetch();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
export default function Team() {
  const { user, isDegraded, logoutState } = useAuth();
  const ar = useLang().lang === 'ar';
  if (!user || !isPrimaryAdmin(user) || isDegraded || logoutState === 'pending')
    return (
      <p role="alert">
        {ar
          ? 'يتطلب هذا القسم جلسة صالحة للمسؤول الرئيسي.'
          : 'A verified primary administrator session is required.'}
      </p>
    );
  return <Directory key={user.id} id={user.id} />;
}
