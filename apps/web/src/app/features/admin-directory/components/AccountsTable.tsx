import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import { ClipboardList, Eye, HandCoins, MessagesSquare, UserCog } from 'lucide-react';
import type {
  ActivityUser,
  AdminAccessRequestStatus,
  AdminUserSummary,
} from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../../lib/auth-provider';
import { roleManagementMode } from '../../../../lib/admin/primary-admin';
import { statusLabel, type ReviewLanguage } from '../../admin-provider-review/copy';
import { formatReviewDate } from '../../admin-provider-review/format-review-date';
import type { ProfileTab } from '../../admin-activity/navigation';
import { roleLabel } from '../user-role-copy';

const countLinks = [
  { tab: 'requests', icon: ClipboardList, ar: 'الطلبات المنشورة', en: 'Published requests' },
  { tab: 'bids', icon: HandCoins, ar: 'العروض المقدمة', en: 'Bids submitted' },
  { tab: 'chats', icon: MessagesSquare, ar: 'المحادثات', en: 'Conversations' },
] as const;

// A historical admin access request does not describe the user's current permissions.
const ACCESS = {
  PENDING: { ar: 'قيد المراجعة', en: 'Pending', tone: 'info' },
  APPROVED: { ar: 'مُعتمد', en: 'Approved', tone: 'success' },
  REJECTED: { ar: 'مرفوض', en: 'Rejected', tone: 'declined' },
  CANCELLED: { ar: 'ملغى', en: 'Cancelled', tone: 'neutral' },
} satisfies Record<AdminAccessRequestStatus, Record<ReviewLanguage | 'tone', string>>;

const STATUS_TONE: Record<string, string> = {
  ACTIVE: 'success',
  SUSPENDED: 'danger',
  LOCKED: 'warning',
  PENDING_VERIFICATION: 'info',
  DELETED: 'neutral',
};

export type Selection = { userId: string; focusRoles: boolean; trigger: HTMLButtonElement };

export function AccountsTable({
  items,
  lang,
  onOpen,
  onProfile,
}: {
  items: (AdminUserSummary | ActivityUser)[];
  onProfile?: (userId: string, tab?: ProfileTab) => void;
  lang: ReviewLanguage;
  onOpen: (selection: Selection) => void;
}) {
  const isAr = lang === 'ar';
  const { user: viewer } = useAuth();
  const columns = {
    activity: isAr ? 'النشاط' : 'Activity',
    last: isAr ? 'آخر نشاط' : 'Last active',
    user: isAr ? 'المستخدم' : 'User',
    roles: isAr ? 'الأدوار' : 'Roles',
    status: isAr ? 'حالة الحساب' : 'Account status',
    access: isAr ? 'آخر طلب لصلاحية الإدارة' : 'Latest admin access request',
    created: isAr ? 'تاريخ الإنشاء' : 'Created',
    action: isAr ? 'إجراءات الحساب' : 'Account actions',
  };
  return (
    <div
      className="accounts-results"
      role="region"
      aria-label={isAr ? 'نتائج البحث عن المستخدمين' : 'Account search results'}
      tabIndex={0}
    >
      <table className="accounts-table">
        <thead>
          <tr>
            <th scope="col">{columns.user}</th>
            <th scope="col">{columns.roles}</th>
            {onProfile && <th scope="col">{columns.activity}</th>}
            <th scope="col">{columns.status}</th>
            <th scope="col" data-testid="col-admin-access">
              {columns.access}
            </th>
            <th scope="col">{onProfile ? columns.last : columns.created}</th>
            <th scope="col">
              <span className="sr-only">{columns.action}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((user) => {
            const access = user.adminAccessRequestStatus && ACCESS[user.adminAccessRequestStatus];
            const editable = roleManagementMode(viewer, user) === 'edit';
            const ActionIcon = editable ? UserCog : Eye;
            const actionLabel = editable
              ? isAr
                ? 'إدارة الأدوار'
                : 'Manage roles'
              : isAr
                ? 'عرض الأدوار'
                : 'View roles';
            const enhanced = 'counts' in user ? user : null;
            const name =
              ('name' in user
                ? user.name
                : [user.firstName, user.lastName].filter(Boolean).join(' ').trim()) ||
              (isAr ? 'حساب بلا اسم' : 'Unnamed account');
            return (
              <tr
                key={user.id}
                onClick={(event) => {
                  const trigger =
                    event.currentTarget.querySelector<HTMLButtonElement>('.accounts-name');
                  if (trigger) onOpen({ userId: user.id, focusRoles: false, trigger });
                }}
              >
                <td className="accounts-person">
                  <div className="flex items-center gap-3">
                    <span className="ad-avatar" aria-hidden>
                      {name
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part.charAt(0))
                        .join(' ')}
                    </span>
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="accounts-name"
                        aria-haspopup={onProfile ? undefined : 'dialog'}
                        onClick={
                          onProfile
                            ? (event) => {
                                event.stopPropagation();
                                onProfile(user.id);
                              }
                            : undefined
                        }
                      >
                        <bdi>{name}</bdi>
                      </button>
                      {isValidEntityCode(user.publicCode, 'user') && (
                        <bdi className="block text-xs" dir="ltr">
                          {user.publicCode}
                        </bdi>
                      )}
                      <p className="ar-muted text-xs">
                        <bdi dir="ltr">{user.email ?? user.phoneNumber ?? '—'}</bdi>
                      </p>
                      {enhanced?.city && <span className="ar-muted text-sm">{enhanced.city}</span>}
                    </div>
                  </div>
                </td>
                <td data-testid="cell-roles">
                  <span className="accounts-label" aria-hidden>
                    {columns.roles}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {user.roles.map((role) => (
                      <span key={role} data-testid="badge-role" className="ar-badge">
                        {roleLabel(role, isAr, user.isPrimaryAdmin)}
                      </span>
                    ))}
                  </div>
                </td>
                {enhanced && onProfile && (
                  <td className="activity-counts">
                    <span className="accounts-label" aria-hidden>
                      {columns.activity}
                    </span>
                    <div>
                      {countLinks.map(({ tab, icon: Icon, ar, en }) => (
                        <button
                          key={tab}
                          type="button"
                          aria-label={
                            (isAr ? ar : en) + ' · ' + name + ' · ' + enhanced.counts[tab]
                          }
                          title={isAr ? ar : en}
                          onClick={(e) => {
                            e.stopPropagation();
                            onProfile(user.id, tab);
                          }}
                        >
                          <Icon size={16} aria-hidden />
                          {enhanced.counts[tab]}
                        </button>
                      ))}
                    </div>
                  </td>
                )}
                <td data-testid="cell-account-status">
                  <span className="accounts-label" aria-hidden>
                    {columns.status}
                  </span>
                  <span
                    data-testid="badge-account-status"
                    className={`ar-badge ar-badge-${STATUS_TONE[user.status] ?? 'neutral'}`}
                  >
                    {statusLabel(user.status, lang)}
                  </span>
                </td>
                <td data-testid="cell-admin-access">
                  <span className="accounts-label" aria-hidden>
                    {columns.access}
                  </span>
                  {access ? (
                    <span
                      data-testid="badge-admin-access"
                      className={`ar-badge ar-badge-${access.tone}`}
                    >
                      {access[lang]}
                    </span>
                  ) : (
                    <span className="ar-muted">—</span>
                  )}
                </td>
                <td className="ar-muted text-xs">
                  <span className="accounts-label" aria-hidden>
                    {enhanced ? columns.last : columns.created}
                  </span>
                  <time dateTime={enhanced ? (enhanced.lastActiveAt ?? undefined) : user.createdAt}>
                    {formatReviewDate(
                      enhanced ? enhanced.lastActiveAt : user.createdAt,
                      lang,
                      '—',
                      true,
                    )}
                  </time>
                </td>
                <td className="accounts-action">
                  <button
                    type="button"
                    className="ar-button"
                    aria-haspopup="dialog"
                    aria-label={`${actionLabel} · ${name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen({ userId: user.id, focusRoles: true, trigger: event.currentTarget });
                    }}
                  >
                    <ActionIcon aria-hidden size={17} />
                    {actionLabel}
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
