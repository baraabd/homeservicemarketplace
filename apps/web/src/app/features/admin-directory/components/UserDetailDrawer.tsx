import { Link } from 'react-router';
import * as Dialog from '@radix-ui/react-dialog';
import { BriefcaseBusiness, History, ShieldCheck, X } from 'lucide-react';
import type { AdminUserSummary } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../../lib/auth-provider';
import { isDedicatedSession } from '../../../../lib/staff-access';
import { setupLink } from '../../passkeys/passkey-route';
import { isPrimaryAdmin, roleManagementMode } from '../../../../lib/admin/primary-admin';
import { useLang } from '../../../i18n/LanguageContext';
import { extractAuthError } from '../../../../lib/auth-errors';
import {
  useAdminUserDetail,
  useUpdateAdminUserRole,
  useUpdateAdminUserStatus,
} from '../../../hooks/admin/useAdminUsers';
import { statusLabel, type ReviewLanguage } from '../../admin-provider-review/copy';
import { formatReviewDate } from '../../admin-provider-review/format-review-date';
import { StatusBadge } from '../../admin-provider-review/components/ReviewPrimitives';
import { DirectoryError } from './DirectoryPrimitives';
import { UserRoles } from './UserRoles';

function AccountSecurity({
  user,
  lang,
  owner,
}: {
  user: AdminUserSummary;
  lang: ReviewLanguage;
  owner: boolean;
}) {
  const isAr = lang === 'ar';
  const contacts = [
    {
      label: isAr ? 'واتساب' : 'WhatsApp',
      value: user.phoneNumber,
      verified: user.phoneVerifiedAt,
    },
    {
      label: isAr ? 'البريد الإلكتروني' : 'Email',
      value: user.email,
      verified: user.emailVerifiedAt,
    },
  ];
  return (
    <section className="accounts-security" aria-labelledby="security-heading">
      <h3 id="security-heading" className="flex items-center gap-2 font-bold">
        <ShieldCheck aria-hidden size={18} />
        {isAr ? 'أمان الحساب' : 'Account security'}
      </h3>
      <dl>
        {contacts.map(({ label, value, verified }) => (
          <div key={label}>
            <dt>
              {label}
              {value && (
                <bdi dir="ltr" className="block ar-muted">
                  {value}
                </bdi>
              )}
            </dt>
            <dd>
              {value ? (
                <>
                  <span
                    className={verified ? 'ar-badge ar-badge-success' : 'ar-badge ar-badge-warning'}
                  >
                    {statusLabel(verified ? 'VERIFIED' : 'UNVERIFIED', lang)}
                  </span>
                  {verified && (
                    <time className="block ar-muted" dateTime={verified}>
                      {formatReviewDate(verified, lang, '—')}
                    </time>
                  )}
                </>
              ) : isAr ? (
                'غير مضاف'
              ) : (
                'Not added'
              )}
            </dd>
          </div>
        ))}
        <div>
          <dt>
            {user.isPrimaryAdmin
              ? isAr
                ? 'المصادقة متعددة العوامل عند تسجيل الدخول'
                : 'Multi-factor authentication at sign-in'
              : isAr
                ? 'المصادقة متعددة العوامل'
                : 'Multi-factor authentication'}
          </dt>
          <dd>
            {user.mfaEnabled ? (isAr ? 'مفعّلة' : 'Enabled') : isAr ? 'غير مفعّلة' : 'Disabled'}
          </dd>
        </div>
        <div>
          <dt>{isAr ? 'تاريخ الإنشاء' : 'Created'}</dt>
          <dd>
            <time dateTime={user.createdAt}>{formatReviewDate(user.createdAt, lang, '—')}</time>
          </dd>
        </div>
        <div>
          <dt>{isAr ? 'آخر تحديث' : 'Updated'}</dt>
          <dd>
            <time dateTime={user.updatedAt}>{formatReviewDate(user.updatedAt, lang, '—')}</time>
          </dd>
        </div>
      </dl>
      {user.isPrimaryAdmin && (
        <p className="ar-muted">
          {isAr
            ? 'مفاتيح المرور لتأكيد القرارات الحساسة منفصلة عن المصادقة عند تسجيل الدخول.'
            : 'Passkey confirmation for sensitive actions is separate from sign-in authentication.'}
          {owner && (
            <Link to={setupLink} className="ar-button ar-button-primary mt-2 w-full">
              {isAr ? 'إدارة مفاتيح المرور' : 'Manage passkeys'}
            </Link>
          )}
        </p>
      )}
    </section>
  );
}

export function UserDetailDrawer({
  userId,
  focusRoles,
  trigger,
  onClose,
  lang,
}: {
  userId: string;
  onClose: () => void;
  lang: ReviewLanguage;
  focusRoles: boolean;
  trigger: HTMLButtonElement;
}) {
  const isAr = lang === 'ar';
  const detailQuery = useAdminUserDetail(userId);
  const setStatus = useUpdateAdminUserStatus();
  const setRole = useUpdateAdminUserRole(userId);
  const busy = setStatus.isPending || setRole.isPending;
  const { user: meUser } = useAuth();
  const { darkMode } = useLang();
  const isSelf = meUser?.id === userId;
  const user = detailQuery.data?.id === userId ? detailQuery.data : undefined;
  const canSuspend =
    user?.isActive && (user.status === 'ACTIVE' || user.status === 'PENDING_VERIFICATION');
  const isAdmin = Boolean(meUser?.id && meUser.roles.includes('admin'));
  const dedicated = isDedicatedSession(user?.roles);
  const canShowStatus =
    isAdmin && user && !dedicated && !user.isPrimaryAdmin && user.status !== 'DELETED';
  const staff = user?.roles.some((role) => role === 'admin' || role === 'technical');

  const L = {
    detail: isAr ? 'تفاصيل المستخدم' : 'User detail',
    close: isAr ? 'إغلاق' : 'Close',
    suspend: isAr ? 'تعليق' : 'Suspend',
    activate: isAr ? 'تفعيل' : 'Activate',
    verificationRequired: isAr
      ? 'لا يزال توثيق بيانات التواصل مطلوبًا. إعادة تفعيل الوصول لا توثّق البريد الإلكتروني أو رقم واتساب.'
      : 'Contact verification is still required. Restoring access does not verify an email address or WhatsApp number.',
    selfWarning: isAr ? 'لا يمكنك تعطيل حسابك الخاص.' : 'You cannot disable your own account.',
    loading: isAr ? 'جارٍ التحميل…' : 'Loading…',
    saving: isAr ? 'جارٍ الحفظ…' : 'Saving…',
    saveFailed: isAr ? 'فشل التحديث.' : 'Update failed.',
    forbidden: isAr
      ? 'لم تعد صلاحياتك تسمح بتغيير حالة الحساب. لم يتغيّر شيء.'
      : 'Your permissions no longer allow changing account status. Nothing changed.',
    signedOut: isAr
      ? 'انتهت جلستك. سجّل الدخول مجدداً؛ لم يتغيّر شيء.'
      : 'Your session has ended. Sign in again. Nothing changed.',
  };

  const onFlip = (next: 'ACTIVE' | 'SUSPENDED') => {
    if (!canShowStatus || isSelf || busy) return;
    setStatus.mutate({ userId, body: { status: next } });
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
          onCloseAutoFocus={(event) => {
            if (trigger.isConnected) {
              event.preventDefault();
              trigger.focus({ preventScroll: true });
            }
          }}
          lang={lang}
          dir={isAr ? 'rtl' : 'ltr'}
          className={`${darkMode ? 'dark' : ''} admin-review accounts-drawer fixed inset-y-0 end-0 z-50 flex w-full max-w-lg flex-col gap-4 overflow-y-auto p-4 sm:p-6 [overflow-wrap:anywhere] shadow-xl`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-600">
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
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="ar-heading">
                  <bdi>
                    {user.firstName} {user.lastName}
                  </bdi>
                </h3>
                {user.publicCode && (
                  <bdi dir="ltr" className="ar-muted">
                    {user.publicCode}
                  </bdi>
                )}
                <StatusBadge value={user.status} lang={lang} />
              </div>

              {isAdmin && !busy && (staff || user.roles.includes('provider')) && (
                <div className="flex flex-wrap gap-2">
                  {staff && (
                    <Link
                      className="ar-button"
                      to={`/admin/audit?actor=${encodeURIComponent(user.id)}&day=today`}
                    >
                      <History aria-hidden size={17} />
                      {isAr ? 'عرض نشاط اليوم' : 'View today’s activity'}
                    </Link>
                  )}
                  {user.roles.includes('provider') && (
                    <Link
                      className="ar-button"
                      to={`/admin/providers?userId=${encodeURIComponent(user.id)}`}
                    >
                      <BriefcaseBusiness aria-hidden size={17} />
                      {isAr ? 'عرض ملف المهني المرتبط' : 'Find linked provider profile'}
                    </Link>
                  )}
                </div>
              )}
              <AccountSecurity user={user} lang={lang} owner={isSelf && isPrimaryAdmin(meUser)} />
              <UserRoles
                user={user}
                isAr={isAr}
                focusRoles={focusRoles}
                mode={roleManagementMode(meUser, user)}
                busy={busy}
                mutation={setRole}
              />

              {canShowStatus && (
                <div className="flex flex-col gap-2 border-t border-slate-200 pt-4 dark:border-slate-600">
                  <h3 className="text-sm font-bold">
                    {isAr ? 'الدخول إلى الحساب' : 'Sign-in access'}
                  </h3>
                  {user.roles.includes('provider') && (
                    <p className="ar-muted text-sm">
                      {isAr
                        ? 'يخص هذا الإجراء تسجيل الدخول. راجع أهلية العمل في ملف المهني.'
                        : 'This action controls sign-in. Review work eligibility in the linked provider profile.'}
                    </p>
                  )}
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
                  <button
                    type="button"
                    disabled={isSelf || busy}
                    onClick={() => onFlip(canSuspend ? 'SUSPENDED' : 'ACTIVE')}
                    className={`ar-button w-full ${canSuspend ? 'ar-button-danger' : 'ar-button-primary'}`}
                  >
                    {setStatus.isPending ? L.saving : canSuspend ? L.suspend : L.activate}
                  </button>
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
