import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { LockKeyhole, Minus, Plus, ShieldCheck } from 'lucide-react';
import type {
  AdminRoleChange,
  AdminUserSummary,
  UpdateUserRoleRequest,
} from '@homeservicemarketplace/contracts';
import type { roleManagementMode } from '../../../../lib/admin/primary-admin';
import {
  usePendingAdminRequest,
  type useUpdateAdminUserRole,
} from '../../../hooks/admin/useAdminUsers';
import { changeImpact, changeLabel, roleError, roleLabel } from '../user-role-copy';
import { directoryButton, directoryPrimary, DirectoryError } from './DirectoryPrimitives';

type RoleReview = { body: UpdateUserRoleRequest } | { requestId: string };
type RoleMutation = ReturnType<typeof useUpdateAdminUserRole>;

interface UserRolesProps {
  user: AdminUserSummary;
  isAr: boolean;
  mode: ReturnType<typeof roleManagementMode>;
  busy: boolean;
  mutation: RoleMutation;
}

function RoleConfirmation({
  intent,
  user,
  isAr,
  busy,
  mutation,
  onFinish,
}: Omit<UserRolesProps, 'mode'> & {
  intent: RoleReview;
  onFinish: () => void;
}) {
  const [decision, setDecision] = useState<'approve' | 'reject' | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const requestId = 'requestId' in intent ? intent.requestId : undefined;
  const change: AdminRoleChange =
    'body' in intent ? intent.body : { role: 'admin', action: 'grant' };
  const review = usePendingAdminRequest(requestId);
  const request = review.data;
  const current =
    'body' in intent
      ? user.roleChanges?.some(
          ({ role, action }) => role === change.role && action === change.action,
        ) &&
        intent.body.expectedRoles.length === user.roles.length &&
        intent.body.expectedRoles.every((role) => user.roles.includes(role))
      : requestId === user.pendingAdminAccessRequestId &&
        request?.id === requestId &&
        request?.applicant.id === user.id &&
        request.status === 'PENDING' &&
        !request.applicant.roles.includes('admin');
  const canApprove =
    user.isActive &&
    request?.applicant.accountStatus === 'ACTIVE' &&
    Boolean(user.emailVerifiedAt || user.phoneVerifiedAt);
  const ready = !requestId || decision === 'reject' || (decision === 'approve' && canApprove);
  const confirmLabel =
    decision === 'reject'
      ? isAr
        ? 'تأكيد الرفض'
        : 'Confirm rejection'
      : requestId
        ? isAr
          ? 'تأكيد القرار'
          : 'Confirm decision'
        : isAr
          ? 'تأكيد التغيير'
          : 'Confirm change';

  function confirm() {
    if (busy || !current || !ready || review.isFetching || review.isError) return;
    if ('body' in intent) mutation.mutate(intent, { onSettled: onFinish });
    else if (decision)
      mutation.mutate({ requestId: intent.requestId, decision }, { onSettled: onFinish });
  }
  const loading = Boolean(requestId && review.isPending);
  return (
    <div className="space-y-3 rounded-xl border border-amber-400 bg-amber-50 p-3 text-slate-950 dark:bg-amber-950 dark:text-amber-50">
      <h4 className="font-bold" tabIndex={-1} ref={title}>
        {requestId
          ? isAr
            ? 'طلب صلاحية الإدارة'
            : 'Administrator access request'
          : changeLabel(change, isAr)}{' '}
        ·{' '}
        <bdi>
          {user.firstName} {user.lastName}
        </bdi>
      </h4>
      {(user.email || user.phoneNumber) && (
        <p>
          <bdi dir="ltr">{user.email ?? user.phoneNumber}</bdi>
        </p>
      )}
      {loading ? (
        <p role="status">{isAr ? 'جارٍ تحميل الطلب…' : 'Loading request…'}</p>
      ) : review.isError ? (
        <DirectoryError isAr={isAr} error={review.error} onRetry={() => void review.refetch()} />
      ) : !current && !mutation.isPending ? (
        <p role="alert">
          {isAr
            ? 'تغيّرت البيانات. راجع الحساب مجددًا.'
            : 'The details changed. Review the account again.'}
        </p>
      ) : (
        <>
          {request && (
            <div className="rounded-lg bg-white p-3 dark:bg-slate-900">
              <p className="font-bold">
                {isAr ? 'سبب طلب صلاحية الإدارة' : 'Reason for administrator access'}
              </p>
              <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {request.justification || (isAr ? 'لم يُذكر سبب.' : 'No reason provided.')}
              </p>
            </div>
          )}
          {request && (
            <fieldset disabled={busy} className="flex flex-wrap gap-x-4">
              <legend className="font-semibold">
                {isAr ? 'قرار المراجعة' : 'Review decision'}
              </legend>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="admin-decision"
                  disabled={!canApprove}
                  checked={decision === 'approve'}
                  onChange={() => setDecision('approve')}
                />
                {isAr ? 'منح صلاحية الإدارة' : 'Approve administrator access'}
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="admin-decision"
                  checked={decision === 'reject'}
                  onChange={() => setDecision('reject')}
                />
                {isAr ? 'رفض الطلب' : 'Reject request'}
              </label>
              {!canApprove && (
                <p>
                  {isAr
                    ? 'تتطلب الموافقة حسابًا نشطًا وبيانات تواصل موثّقة.'
                    : 'Approval requires an active account with a verified contact.'}
                </p>
              )}
            </fieldset>
          )}
          {decision === 'reject' && (
            <p>
              {isAr
                ? 'سيبقى الحساب بأدواره وجلساته الحالية.'
                : 'The account keeps its current roles and sessions.'}
            </p>
          )}
          {(!requestId || decision === 'approve') && (
            <>
              <p>{changeImpact(change, isAr)}</p>
              <p className="font-semibold">
                {isAr
                  ? 'ستُنهى جميع جلسات هذا المستخدم وسيحتاج إلى تسجيل الدخول مجددًا.'
                  : 'All sessions for this user will end. They will need to sign in again.'}
              </p>
            </>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={directoryButton}
          disabled={mutation.isPending}
          onClick={onFinish}
        >
          {isAr ? 'إلغاء' : 'Cancel'}
        </button>
        <button
          type="button"
          className={directoryPrimary}
          disabled={busy || !current || !ready || review.isFetching || review.isError}
          onClick={confirm}
        >
          {mutation.isPending ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : confirmLabel}
        </button>
      </div>
    </div>
  );
}

export function UserRoles({
  user,
  isAr,
  mode,
  busy,
  mutation,
  focusRoles,
}: UserRolesProps & { focusRoles: boolean }) {
  const [intent, setIntent] = useState<RoleReview | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusRoles) heading.current?.focus();
  }, [focusRoles]);
  const admin = user.roles.includes('admin');
  const technical = user.roles.includes('technical');
  const canGrant =
    user.status === 'ACTIVE' &&
    user.isActive &&
    Boolean((user.email && user.emailVerifiedAt) || (user.phoneNumber && user.phoneVerifiedAt));
  const changes =
    user.roleChanges?.filter(({ role, action }) => role !== 'admin' || action !== 'grant') ?? [];
  const requestId =
    !admin && user.adminAccessRequestStatus === 'PENDING'
      ? user.pendingAdminAccessRequestId
      : undefined;

  function begin(next: RoleReview) {
    mutation.reset();
    setIntent(next);
  }
  function finish() {
    setIntent(null);
    heading.current?.focus();
  }

  return (
    <section
      className="space-y-3 rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-600"
      aria-labelledby="account-roles"
    >
      <h3 id="account-roles" className="font-bold" tabIndex={-1} ref={heading}>
        {isAr ? 'أدوار الحساب' : 'Account roles'}
      </h3>
      <ul className="flex flex-wrap gap-2">
        {user.roles.map((role) => (
          <li
            key={role}
            className="rounded-full bg-slate-100 px-3 py-1 font-semibold dark:bg-slate-700"
          >
            {roleLabel(role, isAr, user.isPrimaryAdmin)}
          </li>
        ))}
      </ul>
      {mode === 'readonly' || mode === 'protected' ? (
        <div className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
          <LockKeyhole size={17} className="mt-0.5 shrink-0" aria-hidden />
          <p>
            {mode === 'protected'
              ? isAr
                ? 'حساب المسؤول الرئيسي محمي. لا يمكن تعديل أدواره أو تعطيل دخوله من هنا.'
                : 'The primary administrator is protected. Roles and sign-in cannot be changed here.'
              : user.status === 'DELETED'
                ? isAr
                  ? 'لا يمكن تعديل أدوار حساب محذوف.'
                  : 'A deleted account’s roles cannot be changed.'
                : isAr
                  ? 'الأدوار للعرض فقط. يمكن للمسؤول الرئيسي وحده تعديلها ومراجعة طلبات الإدارة.'
                  : 'Roles are read-only. Only the primary administrator can change them and review access requests.'}
          </p>
        </div>
      ) : mode === 'staff' ? (
        <Link className={directoryButton} to="/admin/team">
          {isAr ? 'إدارة الموظف من الفريق والصلاحيات' : 'Manage employee in Team & permissions'}
        </Link>
      ) : mode === 'technical' ? (
        <>
          <p>
            {isAr
              ? 'هذا الحساب مخصصًا لمتابعة الأعطال. لإضافة أدوار أخرى، استخدم حسابًا منفصلًا ببيانات تواصل موثّقة.'
              : 'This account is dedicated to incident response. Use a separate account with a verified contact for other roles.'}
          </p>
          <p>
            {isAr
              ? 'يمكنك إيقاف هذا الحساب أو إعادة تفعيله من إعدادات الفريق.'
              : 'Use team settings to deactivate or reactivate this account.'}
          </p>
          <Link className={directoryButton} to="/admin/settings/technical-team">
            {isAr ? 'إدارة الحسابات التقنية' : 'Manage technical accounts'}
          </Link>
        </>
      ) : intent ? (
        <RoleConfirmation
          intent={intent}
          user={user}
          isAr={isAr}
          busy={busy}
          mutation={mutation}
          onFinish={finish}
        />
      ) : (
        <>
          {mutation.isError && (
            <p role="alert" className="text-rose-700 dark:text-rose-300">
              {roleError(mutation.error, isAr)}
            </p>
          )}
          {mutation.isSuccess && (
            <p role="status" className="text-green-800 dark:text-green-300">
              {'decision' in mutation.variables && mutation.variables.decision === 'reject'
                ? isAr
                  ? 'رُفض طلب الإدارة. لم تتغيّر الأدوار.'
                  : 'Administrator request rejected. Roles unchanged.'
                : isAr
                  ? 'تم تحديث الأدوار وإنهاء جلسات المستخدم.'
                  : 'Roles updated. The user’s sessions have ended.'}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {changes.map((change) => {
              const Icon = change.action === 'grant' ? Plus : Minus;
              return (
                <button
                  key={change.role}
                  type="button"
                  className={directoryButton}
                  disabled={busy}
                  onClick={() => begin({ body: { ...change, expectedRoles: [...user.roles] } })}
                >
                  <Icon aria-hidden="true" size={16} />
                  {changeLabel(change, isAr)}
                </button>
              );
            })}
            {requestId && (
              <button
                type="button"
                className={directoryPrimary}
                disabled={busy}
                onClick={() => begin({ requestId })}
              >
                <ShieldCheck aria-hidden="true" size={18} />
                {isAr ? 'مراجعة طلب الإدارة' : 'Review administrator request'}
              </button>
            )}
          </div>
          {!canGrant && (
            <p className="text-slate-600 dark:text-slate-300">
              {isAr
                ? 'تتطلب إضافة الأدوار حسابًا نشطًا وبريدًا إلكترونيًا أو رقم واتساب موثّقًا.'
                : 'Adding roles requires an active account with a verified email or WhatsApp number.'}
            </p>
          )}
          {canGrant && !changes.length && !requestId && (
            <p>
              {isAr
                ? 'لا توجد تغييرات متاحة لهذا الحساب.'
                : 'No changes are available for this account.'}
            </p>
          )}
          {admin && user.roles.some((role) => role.startsWith('dispute_')) && (
            <p>
              {isAr
                ? 'أزل صلاحية الأدلة ثم دور النزاعات قبل تغيير نطاق المراجعة أو إزالة الإدارة.'
                : 'Remove evidence access and then the dispute role before changing scope or removing administrator access.'}
            </p>
          )}
          {admin && technical && (
            <p>
              {isAr
                ? 'أزِل الدور التقني أولًا إذا أردت إزالة دور الإدارة.'
                : 'Remove the technical role before removing administrator access.'}
            </p>
          )}
          {!admin && !requestId && (
            <p className="text-slate-600 dark:text-slate-300">
              {isAr
                ? 'لمنح دور الإدارة، اطلب من المستخدم فتح صفحة الإدارة وتقديم طلب الصلاحية. سيظهر الطلب هنا لمراجعته.'
                : 'To grant administrator access, ask the user to request it from the admin page. Their request will appear here for review.'}
            </p>
          )}
        </>
      )}
    </section>
  );
}
