import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { MeResponse } from '@homeservicemarketplace/contracts';
import { useAuth } from '../../../lib/auth-provider';
import { deleteAccount } from '../../../lib/delete-account';
import { extractAuthError } from '../../../lib/auth-error-code';
import { useLang } from '../../i18n/LanguageContext';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../ui/alert-dialog';

function deletionError(reason: string, ar: boolean) {
  switch (reason) {
    case 'ACCOUNT_OPEN_REQUEST':
      return ar
        ? 'أكمل طلباتك الجارية أو ألغها أولًا.'
        : 'Complete or cancel your open requests first.';
    case 'ACCOUNT_ACTIVE_BOOKING':
      return ar
        ? 'أغلق الحجوزات والنزاعات الجارية أولًا.'
        : 'Resolve open bookings and disputes first.';
    case 'ACCOUNT_OPEN_BID':
      return ar
        ? 'اسحب عروضك المعلّقة أو أكمل الأعمال المقبولة أولًا.'
        : 'Withdraw pending quotes or complete accepted work first.';
    case 'ACCOUNT_PAYMENT_PENDING':
      return ar
        ? 'انتظر اكتمال مراجعة الدفعة أو ردّ المبلغ.'
        : 'Wait for the pending payment or refund to settle.';
    case 'ACCOUNT_REAUTH_REQUIRED':
      return ar
        ? 'سجّل الدخول مجددًا، ثم عُد إلى هنا خلال عشر دقائق لتأكيد الحذف.'
        : 'Sign in again, then return here within ten minutes to confirm deletion.';
    case 'ACCOUNT_CHANGED':
      return ar
        ? 'تغيّر الحساب. أعد فتح الإعدادات للتحقق منه.'
        : 'Your account changed. Reopen settings to review it.';
    case 'ACCOUNT_STAFF':
      return ar
        ? 'تواصل مع الإدارة لحذف حساب الموظف.'
        : 'Contact an administrator to remove a staff account.';
    default:
      return ar
        ? 'تعذّر تأكيد الحذف. تحقق من اتصالك وحالة حسابك قبل المحاولة مجددًا.'
        : 'Deletion could not be confirmed. Check your connection and account before trying again.';
  }
}

export function DeleteAccount({
  reauthenticateAt = '/login',
  staffNotice,
}: {
  reauthenticateAt?: string;
  staffNotice?: string;
} = {}) {
  const { user } = useAuth();
  if (!user) return null;
  if (user.roles?.some((role) => !['customer', 'provider', 'seeker'].includes(role)))
    return staffNotice ? <p>{staffNotice}</p> : null;
  return <DeletionDialog key={user.id} user={user} reauthenticateAt={reauthenticateAt} />;
}

function DeletionDialog({
  user,
  reauthenticateAt,
}: {
  user: MeResponse;
  reauthenticateAt: string;
}) {
  const { lang, dir, darkMode } = useLang();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const ar = lang === 'ar';
  const word = ar ? 'حذف' : 'DELETE';
  const confirmed = value.trim() === word;
  const requiresLogin = error === 'ACCOUNT_REAUTH_REQUIRED';

  async function submit() {
    if (pending || !confirmed || requiresLogin) return;
    setPending(true);
    try {
      await deleteAccount({ expectedUserId: user.id, confirmation: word });
    } catch (failure) {
      const { code, status } = extractAuthError(failure);
      setError(status === 401 ? 'ACCOUNT_REAUTH_REQUIRED' : (code ?? 'UNKNOWN'));
      setPending(false);
      return;
    }
    navigate('/login', { replace: true });
    toast.success(
      ar ? 'حُذف حسابك وانتهت جميع الجلسات.' : 'Account deleted. All devices are signed out.',
    );
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        setValue('');
        setError('');
      }}
    >
      <AlertDialogTrigger className="mb-4 flex min-h-12 w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-red-700 focus-visible:outline-2 dark:border-slate-700 dark:bg-slate-800 dark:text-red-300">
        <Trash2 size={18} aria-hidden="true" />
        {ar ? 'حذف الحساب' : 'Delete account'}
      </AlertDialogTrigger>
      <AlertDialogContent
        dir={dir}
        className={`rounded-3xl p-5 text-start ${darkMode ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}`}
        style={{
          maxHeight:
            'calc(100dvh - 2 * max(1rem,env(safe-area-inset-top),env(safe-area-inset-bottom)))',
          maxWidth:
            'min(28rem, calc(100vw - 2 * max(1rem,env(safe-area-inset-left),env(safe-area-inset-right))))',
          overflowY: 'auto',
        }}
      >
        <AlertDialogTitle>
          {ar ? 'هل تريد حذف حسابك نهائيًا؟' : 'Permanently delete your account?'}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-inherit text-sm leading-6">
          <bdi className="mb-2 block break-all font-semibold">{user.email ?? user.phoneNumber}</bdi>
          {ar
            ? 'ستفقد الوصول إلى حساب العميل والمهني وأي باقة متبقية، وسيجري تسجيل خروجك من جميع الأجهزة. لا يمكن التراجع عن الحذف. ألغِ أي اشتراك متجدّد من متجر التطبيقات بشكل منفصل. تُحفظ سجلات المعاملات والمحادثات والتحقق والتدقيق.'
            : 'You will lose access to both customer and professional profiles and any remaining plan time. All devices will be signed out. This cannot be undone. Cancel any recurring store subscription separately in your app store. Transaction, chat, verification and audit records are retained.'}
        </AlertDialogDescription>
        {!requiresLogin && (
          <label className="grid gap-2 text-sm font-medium">
            {ar ? 'اكتب حذف للتأكيد' : 'Type DELETE to confirm'}
            <input
              autoComplete="off"
              spellCheck={false}
              value={value}
              disabled={pending}
              onChange={(event) => setValue(event.target.value)}
              className="min-h-12 w-full min-w-0 rounded-xl border border-slate-400 bg-transparent px-3 text-base focus-visible:outline-2 focus-visible:outline-blue-500"
            />
          </label>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">
            {deletionError(error, ar)}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <AlertDialogCancel
            disabled={pending}
            className="min-h-12 grow rounded-xl bg-transparent text-inherit"
          >
            {ar ? 'إلغاء' : 'Cancel'}
          </AlertDialogCancel>
          {requiresLogin ? (
            <button
              type="button"
              className="min-h-12 grow rounded-xl bg-blue-700 px-3 font-semibold text-white"
              onClick={async () => {
                await logout();
                navigate(reauthenticateAt, { replace: true });
              }}
            >
              {ar ? 'إعادة تسجيل الدخول' : 'Sign in again'}
            </button>
          ) : (
            <button
              type="button"
              disabled={!confirmed || pending}
              onClick={submit}
              className="min-h-12 grow rounded-xl bg-red-700 px-3 font-semibold text-white disabled:bg-slate-200 disabled:text-slate-600"
            >
              {pending
                ? ar
                  ? 'جارٍ الحذف…'
                  : 'Deleting…'
                : ar
                  ? 'حذف نهائي'
                  : 'Delete permanently'}
            </button>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
