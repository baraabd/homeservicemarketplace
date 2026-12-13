import { statusLabel } from '../../admin-provider-review/copy';
import { useState } from 'react';
import { Link } from 'react-router';
import * as Dialog from '@radix-ui/react-dialog';
import { UserCog, UserPlus, X } from 'lucide-react';
import type {
  AdminAccessRequestStatus,
  AdminUserStatus,
  AdminUserSummary,
  UpdateUserStatusRequest,
} from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../../lib/auth-provider';
import { useLang } from '../../../i18n/LanguageContext';
import { extractAuthError } from '../../../../lib/auth-errors';
import {
  useAdminRoles,
  useAdminUserDetail,
  useAdminUsers,
  useUpdateAdminUserRole,
  useUpdateAdminUserStatus,
} from '../../../hooks/admin/useAdminUsers';
import { useDirectoryLocation } from '../hooks/useDirectoryLocation';
import {
  DirectorySearch,
  DirectoryError,
  DirectoryPagination,
  directoryControl,
  directoryButton,
} from './DirectoryPrimitives';

import { roleLabel } from '../user-role-copy';
import { UserRoles } from './UserRoles';

const STATUS_OPTIONS: ReadonlyArray<AdminUserStatus | 'ALL'> = [
  'ALL',
  'ACTIVE',
  'SUSPENDED',
  'LOCKED',
  'PENDING_VERIFICATION',
];

// Phase 4 — the ADMIN-ACCESS-REQUEST axis, rendered as its own badge.
//
// This is deliberately a different colour family from the account-status
// badge: a reader must not be able to mistake "asked for admin access" for
// "the account is active". Null (never asked) renders nothing at all — an
// empty cell is honest, whereas a "NONE" badge invites reading it as a state
// the user is in.
function adminAccessBadgeClass(status: AdminAccessRequestStatus): string {
  // Deliberately a DIFFERENT colour family from statusBadgeClass below.
  //
  // A suspended account and a rejected admin request are different facts about
  // different axes, and they frequently appear in the same row. Painting both
  // rose made the row say "red, red" and told the reader nothing about which
  // axis was in trouble — a real defect the browser tests caught by comparing
  // the two computed backgrounds.
  switch (status) {
    case 'PENDING':
      return 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300';
    case 'APPROVED':
      return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300';
    case 'REJECTED':
      // Purple, not rose: rose is reserved for the ACCOUNT axis (SUSPENDED).
      return 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300';
    case 'CANCELLED':
      return 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

function adminAccessLabel(status: AdminAccessRequestStatus, isAr: boolean): string {
  switch (status) {
    case 'PENDING':
      return isAr ? 'قيد المراجعة' : 'Pending';
    case 'APPROVED':
      return isAr ? 'مُعتمد' : 'Approved';
    case 'REJECTED':
      return isAr ? 'مرفوض' : 'Rejected';
    case 'CANCELLED':
      return isAr ? 'ملغى' : 'Cancelled';
    default:
      return status;
  }
}

function statusBadgeClass(status: AdminUserStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400';
    case 'SUSPENDED':
      return 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400';
    case 'LOCKED':
      return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
    case 'PENDING_VERIFICATION':
      return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
    case 'DELETED':
      return 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

export function UsersSection({ lang }: { lang: string }) {
  const isAr = lang === 'ar';
  const list = useDirectoryLocation();
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const roleFilter = list.params.get('role') || undefined;
  const statusFilter = list.params.get('status') as AdminUserStatus | null;
  const usersQuery = useAdminUsers({
    query: list.params.get('query') || undefined,
    role: roleFilter,
    status: statusFilter || undefined,
    cursor: list.cursor,
    limit: 50,
  });
  const rolesQuery = useAdminRoles();

  const items: AdminUserSummary[] = usersQuery.data?.items ?? [];

  const L = {
    title: isAr ? 'إدارة المستخدمين' : 'User directory',
    rolesAction: isAr ? 'إدارة الأدوار' : 'Manage roles',
    role: isAr ? 'الدور' : 'Role',
    status: isAr ? 'الحالة' : 'Status',
    allRoles: isAr ? 'كل الأدوار' : 'All roles',
    allStatuses: isAr ? 'كل الحالات' : 'All statuses',
    columns: {
      name: isAr ? 'المستخدم' : 'User',
      roles: isAr ? 'الأدوار' : 'Roles',
      status: isAr ? 'الحالة' : 'Status',
      // Phase 4: a THIRD column, because admin standing is a separate axis
      // from the account status next to it.
      adminAccess: isAr ? 'آخر طلب لصلاحية الإدارة' : 'Latest admin access request',
      created: isAr ? 'منذ' : 'Created',
    },
    loading: isAr ? 'جارٍ التحميل…' : 'Loading…',
    empty: isAr ? 'لا يوجد مستخدمون مطابقون.' : 'No users match the current filters.',
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Header + filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-slate-900 dark:text-white text-xl font-extrabold">{L.title}</h2>
        <Link className={directoryButton} to="/admin/settings/technical-team">
          <UserPlus aria-hidden="true" size={18} />
          {isAr ? 'حسابات الفريق التقني' : 'Technical team accounts'}
        </Link>
      </div>
      <div className="flex w-full min-w-0 flex-wrap gap-2">
        <DirectorySearch
          value={list.params.get('query') ?? ''}
          onSearch={(value) => list.filter({ query: value || undefined })}
          isAr={isAr}
        />
        <select
          value={roleFilter ?? ''}
          onChange={(e) => list.filter({ role: e.target.value || undefined })}
          className={`${directoryControl} min-w-0 max-w-full grow sm:grow-0`}
          aria-label={L.role}
        >
          <option value="">{L.allRoles}</option>
          {(rolesQuery.data?.items ?? []).map((r) => (
            <option key={r.id} value={r.name}>
              {roleLabel(r.name, isAr)}
            </option>
          ))}
        </select>
        <select
          value={statusFilter ?? 'ALL'}
          onChange={(e) =>
            list.filter({ status: e.target.value === 'ALL' ? undefined : e.target.value })
          }
          className={`${directoryControl} min-w-0 max-w-full grow sm:grow-0`}
          aria-label={L.status}
        >
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s === 'ALL' ? L.allStatuses : statusLabel(s, isAr ? 'ar' : 'en')}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden">
        {usersQuery.isPending ? (
          <p className="py-12 text-center text-slate-400" role="status">
            {L.loading}
          </p>
        ) : usersQuery.isError ? (
          <DirectoryError
            error={usersQuery.error}
            onRetry={() => void usersQuery.refetch()}
            isAr={isAr}
          />
        ) : items.length === 0 ? (
          <p className="py-12 text-center text-slate-400" role="status">
            {L.empty}
          </p>
        ) : (
          <div className="overflow-x-auto" role="region" aria-label={L.title} tabIndex={0}>
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-700 text-start">
                  <th className="px-2 py-3 lg:px-4 text-slate-600 dark:text-slate-300 text-start text-xs font-bold">
                    {L.columns.name}
                  </th>
                  <th className="px-2 py-3 lg:px-4 text-slate-600 dark:text-slate-300 text-start text-xs font-bold">
                    {L.columns.roles}
                  </th>
                  <th className="px-2 py-3 lg:px-4 text-slate-600 dark:text-slate-300 text-start text-xs font-bold">
                    {L.columns.status}
                  </th>
                  <th
                    className="px-2 py-3 lg:px-4 text-slate-600 dark:text-slate-300 text-start text-xs font-bold"
                    data-testid="col-admin-access"
                  >
                    <span className="block max-w-[7rem] lg:max-w-none">
                      {L.columns.adminAccess}
                    </span>
                  </th>
                  <th className="px-2 py-3 lg:px-4 text-slate-600 dark:text-slate-300 text-start text-xs font-bold">
                    {L.columns.created}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedUserId(u.id)}
                    className="border-b border-slate-50 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/40 cursor-pointer"
                  >
                    <td className="px-2 py-3 lg:px-3">
                      <div className="flex min-w-[15rem] max-w-[16rem] items-center gap-2 lg:max-w-sm">
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => setSelectedUserId(u.id)}
                            aria-haspopup="dialog"
                            className="min-h-11 max-w-full text-start [overflow-wrap:anywhere] font-semibold text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:text-white"
                          >
                            {u.firstName} {u.lastName}
                          </button>
                          <p className="text-slate-600 dark:text-slate-300 text-xs [overflow-wrap:anywhere]">
                            <bdi dir="ltr">{u.email ?? u.phoneNumber ?? '—'}</bdi>
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          aria-label={`${L.rolesAction} · ${u.firstName} ${u.lastName}`}
                          onClick={() => setSelectedUserId(u.id)}
                          className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-blue-50 px-2 text-xs font-bold text-blue-800 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:bg-blue-950 dark:text-blue-200 dark:hover:bg-blue-900"
                        >
                          <UserCog aria-hidden="true" size={16} />
                          {L.rolesAction}
                        </button>
                      </div>
                    </td>
                    <td className="px-2 py-3 lg:px-4" data-testid="cell-roles">
                      <div className="flex max-w-[9rem] flex-wrap gap-1 lg:max-w-none">
                        {u.roles.map((r) => (
                          <span
                            key={r}
                            data-testid="badge-role"
                            className="max-w-full [overflow-wrap:anywhere] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                          >
                            {roleLabel(r, isAr)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-2 py-3 lg:px-4" data-testid="cell-account-status">
                      <span
                        data-testid="badge-account-status"
                        className={`inline-block max-w-[8rem] px-2 py-1 rounded-full text-center ${statusBadgeClass(u.status)}`}
                      >
                        {statusLabel(u.status, isAr ? 'ar' : 'en')}
                      </span>
                    </td>
                    <td className="px-2 py-3 lg:px-4" data-testid="cell-admin-access">
                      {u.adminAccessRequestStatus ? (
                        <span
                          data-testid="badge-admin-access"
                          className={`inline-block max-w-[8rem] px-2 py-1 rounded-full text-center ${adminAccessBadgeClass(
                            u.adminAccessRequestStatus,
                          )}`}
                        >
                          {adminAccessLabel(u.adminAccessRequestStatus, isAr)}
                        </span>
                      ) : (
                        // Never asked. An empty cell is honest; a "NONE" badge
                        // would read as a state the user is in.
                        <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                          —
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-3 lg:px-4 text-slate-600 dark:text-slate-300 text-xs whitespace-nowrap">
                      {new Date(u.createdAt).toLocaleDateString(isAr ? 'ar' : 'en')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <DirectoryPagination
          nextCursor={usersQuery.isError ? null : usersQuery.data?.nextCursor}
          onNext={list.nextPage}
          onPrevious={list.previousPage}
          hasPrevious={list.hasPrevious}
          previousIsFirst={list.previousIsFirst}
          pending={usersQuery.isFetching}
          count={items.length}
          isAr={isAr}
        />
      </div>

      {selectedUserId ? (
        <UserDetailDrawer
          userId={selectedUserId}
          onClose={() => setSelectedUserId(null)}
          lang={lang}
        />
      ) : null}
    </div>
  );
}

function UserDetailDrawer({
  userId,
  onClose,
  lang,
}: {
  userId: string;
  onClose: () => void;
  lang: string;
}) {
  const isAr = lang === 'ar';
  const detailQuery = useAdminUserDetail(userId);
  const setStatus = useUpdateAdminUserStatus();
  const setRole = useUpdateAdminUserRole(userId);
  const busy = setStatus.isPending || setRole.isPending;
  const { user: meUser } = useAuth();
  const { darkMode } = useLang();
  const isSelf = meUser?.id === userId;
  const user = detailQuery.data;
  const isAdmin = Boolean(meUser?.id && meUser.roles.includes('admin'));
  const dedicated = user?.roles.includes('technical') && !user.roles.includes('admin');

  const L = {
    detail: isAr ? 'تفاصيل المستخدم' : 'User detail',
    close: isAr ? 'إغلاق' : 'Close',
    suspend: isAr ? 'تعليق' : 'Suspend',
    activate: isAr ? 'تفعيل' : 'Activate',
    verificationRequired: isAr
      ? 'لا يزال توثيق بيانات التواصل مطلوبًا. إعادة تفعيل الوصول لا توثّق البريد الإلكتروني أو رقم واتساب.'
      : 'Contact verification is still required. Restoring access does not verify an email address or WhatsApp number.',
    selfWarning: isAr
      ? 'لا يمكنك تعطيل حسابك الخاص. يمكن لمسؤول آخر تعديل أدوارك.'
      : 'You cannot disable your own account. Another administrator can change your roles.',
    loading: isAr ? 'جارٍ التحميل…' : 'Loading…',
    saving: isAr ? 'جارٍ الحفظ…' : 'Saving…',
    saveFailed: isAr ? 'فشل التحديث.' : 'Update failed.',
    forbidden: isAr
      ? 'لم تعد صلاحياتك تسمح بتغيير حالة الحساب. لم يتغيّر شيء.'
      : 'Your permissions no longer allow changing account status. Nothing changed.',
    signedOut: isAr
      ? 'انتهت جلستك. سجّل الدخول مجدداً؛ لم يتغيّر شيء.'
      : 'Your session has ended. Sign in again; nothing changed.',
  };

  const onFlip = (next: 'ACTIVE' | 'SUSPENDED') => {
    if (!user || isSelf || !isAdmin || dedicated || busy) return;
    const body: UpdateUserStatusRequest = { status: next };
    setStatus.mutate({ userId: user.id, body });
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content
          aria-describedby={undefined}
          dir={isAr ? 'rtl' : 'ltr'}
          className={`${darkMode ? 'dark' : ''} fixed inset-y-0 end-0 z-50 flex w-full max-w-md flex-col gap-4 overflow-y-auto bg-white p-4 sm:p-6 [overflow-wrap:anywhere] text-slate-900 shadow-xl dark:bg-slate-800 dark:text-white`}
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-lg font-bold text-slate-900 dark:text-white">
              {L.detail}
            </Dialog.Title>
            <button
              disabled={busy}
              onClick={onClose}
              className="flex size-11 items-center justify-center rounded-xl hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 dark:hover:bg-slate-700"
              aria-label={L.close}
            >
              <X size={18} />
            </button>
          </div>

          {detailQuery.isPending ? (
            <p className="text-slate-400" role="status">
              {L.loading}
            </p>
          ) : detailQuery.isError || !user ? (
            <DirectoryError
              isAr={isAr}
              error={detailQuery.error}
              onRetry={() => void detailQuery.refetch()}
            />
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <p className="text-slate-900 dark:text-white text-base font-bold">
                  {user.firstName} {user.lastName}
                </p>
                <p className="break-all text-slate-600 dark:text-slate-300 text-sm" dir="ltr">
                  {user.email ?? user.phoneNumber ?? '—'}
                </p>
                <span
                  className={`mt-1 inline-block w-fit px-2 py-1 rounded-full ${statusBadgeClass(user.status)}`}
                >
                  {statusLabel(user.status, isAr ? 'ar' : 'en')}
                </span>
              </div>

              <UserRoles
                user={user}
                isAr={isAr}
                canEdit={isAdmin && !isSelf}
                busy={busy}
                mutation={setRole}
              />

              <div className="grid grid-cols-2 gap-3 text-slate-600 dark:text-slate-300 text-xs">
                <div>
                  <p className="font-bold">{isAr ? 'توثيق البريد' : 'Email verified'}</p>
                  <p>
                    {user.emailVerifiedAt
                      ? new Date(user.emailVerifiedAt).toLocaleString(lang)
                      : '—'}
                  </p>
                </div>
                <div>
                  <p className="font-bold">{isAr ? 'توثيق واتساب' : 'WhatsApp verified'}</p>
                  <p>
                    {user.phoneVerifiedAt
                      ? new Date(user.phoneVerifiedAt).toLocaleString(lang)
                      : '—'}
                  </p>
                  <bdi>{user.phoneNumber ?? ''}</bdi>
                </div>
                <div>
                  <p className="font-bold">MFA</p>
                  <p>{user.mfaEnabled ? '✓' : '—'}</p>
                </div>
                <div>
                  <p className="font-bold">{isAr ? 'تاريخ الإنشاء' : 'Created'}</p>
                  <p>{new Date(user.createdAt).toLocaleString(lang)}</p>
                </div>
                <div>
                  <p className="font-bold">{isAr ? 'آخر تحديث' : 'Updated'}</p>
                  <p>{new Date(user.updatedAt).toLocaleString(lang)}</p>
                </div>
              </div>

              {user.roles.includes('provider') && (
                <Link
                  className={directoryButton}
                  to={`/admin/providers?userId=${encodeURIComponent(user.id)}`}
                  onClick={onClose}
                >
                  {isAr ? 'عرض ملف المهني المرتبط' : 'Find linked provider profile'}
                </Link>
              )}
              {isAdmin && !dedicated && (
                <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 dark:border-slate-600">
                  <h3 className="text-sm font-bold">{isAr ? 'حالة الحساب' : 'Account status'}</h3>
                  {!user.emailVerifiedAt && !user.phoneVerifiedAt ? (
                    <p className="text-slate-600 dark:text-slate-300 text-sm" role="status">
                      {L.verificationRequired}
                    </p>
                  ) : null}
                  {isSelf ? (
                    <p className="text-amber-800 dark:text-amber-200 text-sm" role="status">
                      {L.selfWarning}
                    </p>
                  ) : null}
                  {user.isActive &&
                  (user.status === 'ACTIVE' || user.status === 'PENDING_VERIFICATION') ? (
                    <button
                      type="button"
                      disabled={isSelf || busy}
                      onClick={() => onFlip('SUSPENDED')}
                      className="min-h-11 w-full py-2 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 bg-rose-600 text-white disabled:opacity-50 disabled:cursor-not-allowed text-sm font-bold"
                    >
                      {setStatus.isPending ? L.saving : L.suspend}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isSelf || busy}
                      onClick={() => onFlip('ACTIVE')}
                      className="min-h-11 w-full py-2 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 bg-green-700 text-white disabled:opacity-50 disabled:cursor-not-allowed text-sm font-bold"
                    >
                      {setStatus.isPending ? L.saving : L.activate}
                    </button>
                  )}
                  {setStatus.isError ? (
                    <p className="text-rose-600 text-sm" role="alert">
                      {(() => {
                        // R17-D: say why, never echo the server text.
                        const { status } = extractAuthError(setStatus.error);
                        return status === 403
                          ? L.forbidden
                          : status === 401
                            ? L.signedOut
                            : L.saveFailed;
                      })()}
                    </p>
                  ) : null}
                </div>
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
