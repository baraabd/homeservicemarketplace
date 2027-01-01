import { codeOf } from './code-of';
import type { ReactNode } from 'react';
import { ChevronLeft, ChevronUp, ChevronDown, ChevronsUpDown, LockKeyhole } from 'lucide-react';
import type {
  ActivityRows,
  ActivitySection,
  ActivityQuery,
  ActivityPerson,
  ActivityJob,
  ActivityUser,
} from '@homeservicemarketplace/contracts';
import type { Selection } from '../admin-directory/components/AccountsTable';
import { roleLabel } from '../admin-directory/user-role-copy';
import { useDetail } from './detail/detail-data';
import { Amount, DisplayCode, Jump } from './detail/DetailPrimitives';
import { Avatar, PersonLink, Status, Stamp } from './primitives';
import { useActivityNavigation } from './navigation';

type Row = ActivityRows[ActivitySection];
type Sort = NonNullable<ActivityQuery['sort']>;
type Column = [string, Sort?];
type OpenAccount = (selection: Selection) => void;
const keyOf = (item: { id: string; publicCode?: string }) => item.publicCode || item.id;
function columns(ar: boolean): Record<ActivitySection, Column[]> {
  const user = ar ? 'العميل' : 'Customer';
  const city = ar ? 'المدينة' : 'City';
  const status = ar ? 'الحالة' : 'Status';
  const request = ar ? 'الطلب' : 'Request';
  const bids: Column = [ar ? 'العروض' : 'Bids', 'bids'];
  const orders: Column[] = [
    [request],
    [user],
    [city],
    bids,
    [ar ? 'المهني المختار' : 'Selected provider'],
    [status],
    [ar ? 'التاريخ' : 'Date', 'date'],
  ];
  return {
    users: [
      [ar ? 'المستخدم' : 'User', 'name'],
      [ar ? 'الدور' : 'Role'],
      [city],
      [ar ? 'طلباته' : 'Requests', 'requests'],
      bids,
      [ar ? 'المحادثات' : 'Conversations', 'chats'],
      [ar ? 'آخر نشاط' : 'Last active', 'date'],
      [status],
    ],
    requests: orders,
    drafts: orders,
    bids: [
      [ar ? 'العرض والمهني' : 'Bid and provider'],
      [request],
      [ar ? 'القيمة' : 'Amount', 'price'],
      [status],
      [ar ? 'التقديم' : 'Submitted', 'date'],
    ],
    chats: [
      [ar ? 'المحادثة والعميل' : 'Conversation and customer'],
      [ar ? 'المهني' : 'Provider'],
      [request],
      [ar ? 'الرسائل' : 'Messages', 'messages'],
      [ar ? 'الارتباط' : 'Association'],
      [ar ? 'آخر رسالة' : 'Last message', 'date'],
    ],
    cases: [
      [ar ? 'النزاع' : 'Dispute'],
      [request],
      [ar ? 'الطرفان' : 'Parties'],
      [ar ? 'الأولوية' : 'Priority'],
      [status],
      [ar ? 'فتح النزاع' : 'Opened', 'date'],
    ],
  };
}

function RoleBadges({ user, ar }: { user: ActivityUser; ar: boolean }) {
  const provider = user.roles.includes('provider');
  const customer = user.roles.some((role) => role === 'seeker' || role === 'customer');
  return (
    <>
      {(provider || customer) && (
        <span
          data-testid="badge-role"
          className={'pill ' + (provider ? (customer ? 'teal' : 'violet') : 'blue')}
        >
          {customer && provider
            ? ar
              ? 'عميل ومهني'
              : 'Customer and provider'
            : roleLabel(provider ? 'provider' : 'customer', ar)}
        </span>
      )}
      {user.roles
        .filter((role) => !['customer', 'seeker', 'provider'].includes(role))
        .map((role) => (
          <span data-testid="badge-role" className="pill gray" key={role}>
            {roleLabel(role, ar, user.isPrimaryAdmin)}
          </span>
        ))}
      {!user.roles.length && '—'}
    </>
  );
}
function accountCells(user: ActivityUser, ar: boolean, onOpen?: OpenAccount): ReactNode[] {
  const action = (focusRoles: boolean, label: string, child: ReactNode) =>
    onOpen ? (
      <button
        type="button"
        className="role-action"
        title={label}
        aria-label={label + ' · ' + user.name}
        data-testid={focusRoles ? 'cell-roles' : 'cell-account-status'}
        onClick={(e) => onOpen({ focusRoles, userId: user.id, trigger: e.currentTarget })}
      >
        {child}
      </button>
    ) : (
      child
    );
  return [
    <PersonLink
      person={{ name: user.name, id: user.id, publicCode: user.publicCode }}
      key="name"
    />,
    action(true, ar ? 'عرض الأدوار' : 'View roles', <RoleBadges user={user} ar={ar} />),
    user.city || '—',
    ...(['requests', 'bids', 'chats'] as const).map((tab) => (
      <Jump
        key={tab}
        variant={'count ' + (!user.counts[tab] ? 'zero' : '')}
        kind="users"
        id={keyOf(user)}
        tab={tab}
      >
        {user.counts[tab]}
      </Jump>
    )),
    <Stamp key="last" value={user.lastActiveAt} />,
    action(
      false,
      ar ? 'إجراءات الحساب' : 'Account actions',
      <>
        <span data-testid="badge-account-status">
          <Status value={user.status} />
        </span>
        {user.adminAccessRequestStatus === 'PENDING' && (
          <span data-testid="cell-admin-access">
            <span className="pill amber" data-testid="badge-admin-access">
              {ar ? 'قيد المراجعة' : 'Pending'}
            </span>
          </span>
        )}
      </>,
    ),
  ];
}
function party(p: ActivityPerson) {
  const id = p.publicCode || p.id;
  return id ? (
    <Jump kind="users" id={id} variant="link">
      {p.name}
    </Jump>
  ) : (
    p.name || '—'
  );
}
function job(item: ActivityJob, ar: boolean) {
  const draft = 'updatedAt' in item;
  return (
    <Jump kind={draft ? 'drafts' : 'requests'} id={keyOf(item)} variant="stack link">
      <b>
        {draft && (ar ? 'مسودة · ' : 'Draft · ')}
        {item.title || item.service || (ar ? 'خدمة غير محددة' : 'Unspecified service')}
      </b>
      <small>
        <DisplayCode item={item} />
      </small>
    </Jump>
  );
}
function recordLink(row: Row, section: ActivitySection, person: ActivityPerson) {
  return (
    <Jump kind={section} id={keyOf(row)} variant="person link">
      <Avatar name={person.name} />
      <span className="stack">
        <b>{person.name}</b>
        <small>
          <DisplayCode item={row} />
        </small>
      </span>
    </Jump>
  );
}
function cells(row: Row, ar: boolean, onOpen?: OpenAccount): ReactNode[] {
  if ('counts' in row) return accountCells(row, ar, onOpen);
  if ('messageCount' in row)
    return [
      recordLink(row, 'chats', row.request.client),
      <PersonLink key="p" person={row.provider} size="sm" sub={null} />,
      job(row.request, ar),
      <span className="flex" key="count">
        <LockKeyhole size={15} />
        {row.messageCount}
      </span>,
      row.association === 'ACCEPTED' ? (
        <span key="chosen" className="pill green">
          {ar ? 'عرض مقبول' : 'Accepted bid'}
        </span>
      ) : (
        <Status value={row.association} key="association" />
      ),
      <Stamp key="date" value={row.lastMessageAt} />,
    ];
  if ('amount' in row)
    return [
      recordLink(row, 'bids', row.provider),
      job(row.request, ar),
      <Jump key="offer" variant="link" kind="bids" id={keyOf(row)}>
        <b>
          <Amount bid={row} />
        </b>
      </Jump>,
      <Status key="status" value={row.status} />,
      <Stamp key="date" value={row.createdAt} />,
    ];
  if ('priority' in row)
    return [
      <Jump key="case" kind="cases" id={keyOf(row)} variant="stack link">
        <b>{row.reason}</b>
        <small>
          <DisplayCode item={row} />
        </small>
      </Jump>,
      job(row.request, ar),
      <div key="parties" className="stack">
        {party(row.request.client)}
        {party(row.provider)}
      </div>,
      <Status key="priority" value={row.priority} />,
      <Status key="status" value={row.status} />,
      <Stamp key="date" value={row.createdAt} />,
    ];
  return [
    job(row, ar),
    <PersonLink key="c" person={row.client} sub={null} size="sm" />,
    row.city || '—',
    'bidCount' in row ? row.bidCount : '—',
    'winner' in row && row.winner ? party(row.winner.provider) : '—',
    <Status key="status" value={row.status} />,
    <Stamp key="date" time={false} value={'updatedAt' in row ? row.updatedAt : row.createdAt} />,
  ];
}
interface Props {
  rows: Row[];
  section: ActivitySection;
  compact?: boolean;
  onOpen?: OpenAccount;
  filters?: ActivityQuery;
  onSort?: (sort: Sort) => void;
}
export function ActivityTable({ rows, section, compact, onOpen, filters, onSort }: Props) {
  const { ar } = useDetail();
  const { open } = useActivityNavigation();
  const head = columns(ar)[section];
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {head.map(([label, sort]) => {
              const active = !compact && sort && (filters?.sort || 'date') === sort;
              const asc = filters?.dir === 'asc';
              const Icon = active ? (asc ? ChevronUp : ChevronDown) : ChevronsUpDown;
              return (
                <th
                  scope="col"
                  key={label}
                  aria-sort={active ? (asc ? 'ascending' : 'descending') : undefined}
                >
                  {sort && onSort && !compact ? (
                    <button
                      className={'btn sort ' + (active ? 'on' : '')}
                      type="button"
                      onClick={() => onSort(sort)}
                    >
                      {label}
                      <Icon size={15} />
                    </button>
                  ) : (
                    label
                  )}
                </th>
              );
            })}
            <th scope="col" className="more">
              <span className="sr">{ar ? 'فتح' : 'Open'}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const kind = 'updatedAt' in row ? 'drafts' : section;
            const id = keyOf(row);
            return (
              <tr
                data-row={kind}
                data-id={id}
                key={kind + id}
                onClick={(e) => {
                  if (
                    e.target instanceof Element &&
                    !e.target.closest('button,a') &&
                    !window.getSelection()?.toString()
                  )
                    open(kind, id);
                }}
              >
                {cells(row, ar, onOpen).map((cell, index) => (
                  <td
                    key={head[index][0]}
                    className={!index ? 'first' : undefined}
                    data-label={head[index][0]}
                  >
                    {cell}
                  </td>
                ))}
                <td className="more">
                  <button type="button" className="morebtn" onClick={() => open(kind, id)}>
                    <ChevronLeft size={18} />
                    <span className="sr">
                      {ar ? 'فتح ' : 'Open '}
                      {codeOf(row)}
                    </span>
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
