import { lazy, useState } from 'react';
import { Link } from 'react-router';
import { ListRestart, SearchX, UserPlus, Users } from 'lucide-react';
import type { AdminUserStatus } from '@homeservicemarketplace/contracts';
import { useAdminRoles, useAdminUsers } from '../../../hooks/admin/useAdminUsers';
import { useAuth } from '../../../../lib/auth-provider';
import { isPrimaryAdmin } from '../../../../lib/admin/primary-admin';
import { statusLabel, type ReviewLanguage } from '../../admin-provider-review/copy';
import { extractAuthError } from '../../../../lib/auth-errors';
import { AsyncBoundary } from '../../../AsyncBoundary';
import { useActivitySummary } from '../../admin-activity/activity-api';
import { AccountsTable, type Selection } from './AccountsTable';
import { useDirectoryLocation } from '../hooks/useDirectoryLocation';
import { DIRECTORY_COPY } from '../copy';
import { roleLabel } from '../user-role-copy';
import { DirectorySearch, DirectoryError, DirectoryPagination } from './DirectoryPrimitives';
import { UserDetailDrawer } from './UserDetailDrawer';
import '../../admin-provider-review/admin-review.css';
import '../admin-directory.css';
import '../users.css';

const ActivityDesk = lazy(() => import('../../admin-activity/ActivityDesk'));
const STATUS_OPTIONS: readonly AdminUserStatus[] = [
  'ACTIVE',
  'SUSPENDED',
  'LOCKED',
  'PENDING_VERIFICATION',
];

export function UsersSection({ lang }: { lang: ReviewLanguage }) {
  const isAr = lang === 'ar';
  const { user: viewer } = useAuth();
  const primary = isPrimaryAdmin(viewer);
  const summary = useActivitySummary();
  // During a rolling upgrade the earlier API has only the account directory.
  // Never downgrade on a permissions or authentication failure.
  const legacy = summary.isError
    ? extractAuthError(summary.error).status === 404
    : summary.isSuccess && typeof summary.data?.users !== 'number';
  if (summary.isSuccess && !legacy)
    return (
      <AsyncBoundary>
        <ActivityDesk key={viewer?.id} lang={lang} summary={summary.data} />
      </AsyncBoundary>
    );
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

      {legacy ? (
        <AccountDirectory lang={lang} />
      ) : summary.isError ? (
        <DirectoryError isAr={isAr} error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <p role="status">{isAr ? 'جارٍ تحميل السجلات…' : 'Loading records…'}</p>
      )}
    </section>
  );
}

function AccountDirectory({ lang }: { lang: ReviewLanguage }) {
  const isAr = lang === 'ar';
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
    <>
      {' '}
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
    </>
  );
}
