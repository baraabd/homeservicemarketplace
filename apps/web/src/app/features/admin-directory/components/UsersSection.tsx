import { useState } from 'react';
import { Link } from 'react-router';
import { Eye, ListRestart, SearchX, UserCog, UserPlus, Users } from 'lucide-react';
import type {
  AdminAccessRequestStatus,
  AdminUserStatus,
  AdminUserSummary,
} from '@homeservicemarketplace/contracts';
import { useAdminRoles, useAdminUsers } from '../../../hooks/admin/useAdminUsers';
import { useAuth } from '../../../../lib/auth-provider';
import { isPrimaryAdmin, roleManagementMode } from '../../../../lib/admin/primary-admin';
import { statusLabel, type ReviewLanguage } from '../../admin-provider-review/copy';
import { formatReviewDate } from '../../admin-provider-review/format-review-date';
import { useDirectoryLocation } from '../hooks/useDirectoryLocation';
import { DIRECTORY_COPY } from '../copy';
import { roleLabel } from '../user-role-copy';
import { DirectorySearch, DirectoryError, DirectoryPagination } from './DirectoryPrimitives';
import { UserDetailDrawer } from './UserDetailDrawer';
import '../../admin-provider-review/admin-review.css';
import '../admin-directory.css';
import '../users.css';

const STATUS_OPTIONS: readonly AdminUserStatus[] = [
  'ACTIVE',
  'SUSPENDED',
  'LOCKED',
  'PENDING_VERIFICATION',
];

// A historical admin access request does not describe the user's current permissions.
const ACCESS = {
  PENDING: { ar: 'قيد المراجعة', en: 'Pending', tone: 'info' },
  APPROVED: { ar: 'مُعتمد', en: 'Approved', tone: 'success' },
  REJECTED: { ar: 'مرفوض', en: 'Rejected', tone: 'declined' },
  CANCELLED: { ar: 'ملغى', en: 'Cancelled', tone: 'neutral' },
} satisfies Record<AdminAccessRequestStatus, Record<ReviewLanguage | 'tone', string>>;

const STATUS_TONE: Record<AdminUserStatus, string> = {
  ACTIVE: 'success',
  SUSPENDED: 'danger',
  LOCKED: 'warning',
  PENDING_VERIFICATION: 'info',
  DELETED: 'neutral',
};

type Selection = { userId: string; focusRoles: boolean; trigger: HTMLButtonElement };

function AccountsTable({
  items,
  lang,
  onOpen,
}: {
  items: AdminUserSummary[];
  lang: ReviewLanguage;
  onOpen: (selection: Selection) => void;
}) {
  const isAr = lang === 'ar';
  const { user: viewer } = useAuth();
  const columns = {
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
            <th scope="col">{columns.status}</th>
            <th scope="col" data-testid="col-admin-access">
              {columns.access}
            </th>
            <th scope="col">{columns.created}</th>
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
            const name =
              [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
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
                      {user.firstName?.[0]}
                      {user.lastName?.[0]}
                    </span>
                    <div className="min-w-0">
                      <button type="button" className="accounts-name" aria-haspopup="dialog">
                        <bdi>{name}</bdi>
                      </button>
                      <p className="ar-muted text-xs">
                        <bdi dir="ltr">{user.email ?? user.phoneNumber ?? '—'}</bdi>
                      </p>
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
                <td data-testid="cell-account-status">
                  <span className="accounts-label" aria-hidden>
                    {columns.status}
                  </span>
                  <span
                    data-testid="badge-account-status"
                    className={`ar-badge ar-badge-${STATUS_TONE[user.status]}`}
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
                    {columns.created}
                  </span>
                  <time dateTime={user.createdAt}>
                    {formatReviewDate(user.createdAt, lang, '—', true)}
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

export function UsersSection({ lang }: { lang: ReviewLanguage }) {
  const isAr = lang === 'ar';
  const { user: viewer } = useAuth();
  const primary = isPrimaryAdmin(viewer);
  const list = useDirectoryLocation();
  const [selection, setSelection] = useState<Selection | null>(null);
  const query = list.params.get('query') || undefined;
  const role = list.params.get('role') || undefined;
  const status = STATUS_OPTIONS.find((option) => option === list.params.get('status'));
  const users = useAdminUsers({ query, role, status, cursor: list.cursor, limit: 50 });
  const roles = useAdminRoles();
  const items = users.isError ? [] : (users.data?.items ?? []);
  const t = DIRECTORY_COPY[lang];

  return (
    <section
      className="admin-review admin-directory ar-stack accounts"
      lang={lang}
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <header className="ad-page-header">
        <div className="ad-header-main">
          <span className="ad-header-icon" aria-hidden>
            <Users size={26} />
          </span>
          <div>
            <h2 className="ar-title">
              {isAr ? 'الحسابات والصلاحيات' : 'Accounts and permissions'}
            </h2>
            <p className="ar-muted">
              {primary
                ? isAr
                  ? 'اختر «إدارة الأدوار» لإضافة دور أو إزالته أو مراجعة طلب صلاحية الإدارة.'
                  : 'Choose Manage roles to add or remove a role or review an administrator request.'
                : isAr
                  ? 'يمكنك مراجعة أمان الحسابات وأدوارها. تعديل الأدوار متاح للمسؤول الرئيسي فقط.'
                  : 'You can review account security and roles. Only the primary administrator can change roles.'}
            </p>
          </div>
        </div>
        {primary && (
          <div className="ad-header-actions">
            <Link className="ar-button" to="/admin/settings/technical-team">
              <UserPlus aria-hidden size={18} />
              {isAr ? 'حسابات الفريق التقني' : 'Technical team accounts'}
            </Link>
          </div>
        )}
      </header>

      <div className="ar-card ad-results">
        <div className="accounts-filters">
          <DirectorySearch
            semantic
            value={query ?? ''}
            onSearch={(value) => list.filter({ query: value || undefined })}
            isAr={isAr}
          />
          <label className="ad-filter-label">
            <span>{isAr ? 'الدور' : 'Role'}</span>
            <select
              value={role ?? ''}
              onChange={(e) => list.filter({ role: e.target.value || undefined })}
              className="ar-input"
              aria-label={isAr ? 'الدور' : 'Role'}
            >
              <option value="">{isAr ? 'كل الأدوار' : 'All roles'}</option>
              {roles.data?.items.map((r) => (
                <option key={r.id} value={r.name}>
                  {roleLabel(r.name, isAr)}
                </option>
              ))}
            </select>
          </label>
          <label className="ad-filter-label">
            <span>{isAr ? 'الحالة' : 'Status'}</span>
            <select
              value={status ?? 'ALL'}
              onChange={(e) =>
                list.filter({ status: e.target.value === 'ALL' ? undefined : e.target.value })
              }
              className="ar-input"
              aria-label={isAr ? 'الحالة' : 'Status'}
            >
              <option value="ALL">{isAr ? 'كل الحالات' : 'All statuses'}</option>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s, lang)}
                </option>
              ))}
            </select>
          </label>
          {(role || status || query) && (
            <button
              type="button"
              className="ar-button"
              onClick={() => list.filter({ role: undefined, status: undefined, query: undefined })}
            >
              <ListRestart aria-hidden size={18} />
              {t.clear}
            </button>
          )}
        </div>
        {roles.isError && (
          <DirectoryError error={roles.error} onRetry={() => void roles.refetch()} isAr={isAr} />
        )}
        <div aria-busy={users.isFetching}>
          {users.isPending ? (
            <p className="ad-empty" role="status">
              {isAr ? 'جارٍ التحميل…' : 'Loading…'}
            </p>
          ) : users.isError ? (
            <DirectoryError error={users.error} onRetry={() => void users.refetch()} isAr={isAr} />
          ) : items.length === 0 ? (
            <div className="ad-empty" role="status">
              <SearchX size={32} aria-hidden />
              <p>{isAr ? 'لا يوجد مستخدمون مطابقون.' : 'No users match the current filters.'}</p>
            </div>
          ) : (
            <AccountsTable items={items} lang={lang} onOpen={setSelection} />
          )}
        </div>
        <DirectoryPagination
          nextCursor={users.isError ? null : users.data?.nextCursor}
          onNext={list.nextPage}
          onPrevious={list.previousPage}
          hasPrevious={list.hasPrevious}
          previousIsFirst={list.previousIsFirst}
          pending={users.isFetching}
          count={items.length}
          isAr={isAr}
        />
      </div>
      {selection && (
        <UserDetailDrawer {...selection} onClose={() => setSelection(null)} lang={lang} />
      )}
    </section>
  );
}
