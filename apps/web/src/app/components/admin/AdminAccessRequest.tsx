import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  MyAdminAccessResponse,
  SubmitAdminAccessRequestRequest,
} from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-provider';
import { useLang } from '../../i18n/LanguageContext';

const path = '/v1/me/admin-access';
const button =
  'min-h-11 rounded-xl border border-slate-400 px-4 py-2 font-semibold disabled:opacity-60';

export default function AdminAccessRequest() {
  const { user } = useAuth();
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [reason, setReason] = useState('');
  const client = useQueryClient();
  const queryKey = ['my-admin-access', user?.id];
  const status = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<MyAdminAccessResponse>(path, { signal })).data,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const action = useMutation({
    retry: false,
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async (operation: 'submit' | 'withdraw') => {
      if (operation === 'withdraw') await api.post(path + '/cancel');
      else {
        const body: SubmitAdminAccessRequestRequest = reason.trim()
          ? { justification: reason.trim() }
          : {};
        await api.post(path, body);
      }
    },
    onSuccess: () => setReason(''),
    // Reconcile pending decisions and ambiguous transport failures against the server.
    onSettled: () => client.invalidateQueries({ queryKey, exact: true }),
  });
  const busy = action.isPending || status.isFetching;
  const verified =
    (user?.email && user.emailVerifiedAt) || (user?.phoneNumber && user.phoneVerifiedAt);
  const current = status.data;
  return (
    <div
      className="grid gap-3 rounded-xl bg-slate-100 p-4 text-start text-sm text-slate-900 dark:bg-slate-900 dark:text-slate-100"
      aria-busy={busy}
    >
      {status.isPending ? (
        <p role="status">{ar ? 'جارٍ التحقق من طلبك…' : 'Checking your request…'}</p>
      ) : status.isError || !current ? (
        <>
          <p role="alert">{ar ? 'تعذّر تحميل حالة الطلب.' : 'Could not load your request.'}</p>
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => void status.refetch()}
          >
            {ar ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </>
      ) : current.hasAdminRole ? (
        <p role="status">
          {ar ? 'أعد تسجيل الدخول لاستخدام صلاحية الإدارة.' : 'Sign in again to use admin access.'}
        </p>
      ) : current.isPending ? (
        <>
          <p role="status">
            {ar
              ? 'طلبك بانتظار مراجعة المسؤول الرئيسي.'
              : 'Your request is awaiting review by the primary administrator.'}
          </p>
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => action.mutate('withdraw')}
          >
            {ar ? 'سحب الطلب' : 'Withdraw request'}
          </button>
        </>
      ) : (
        <>
          {current.latestRequest?.status === 'CANCELLED' && (
            <p role="status">{ar ? 'تم سحب طلبك.' : 'Request withdrawn.'}</p>
          )}
          {current.latestRequest?.status === 'REJECTED' && (
            <p role="status" className="break-words">
              {ar ? 'رُفض طلبك السابق.' : 'Your previous request was declined.'}{' '}
              <bdi>{current.latestRequest.decisionNote}</bdi>
            </p>
          )}
          {!verified ? (
            <p>
              {ar
                ? 'وثّق بريدك الإلكتروني أو رقم واتساب أولًا.'
                : 'Verify your email or WhatsApp number first.'}
            </p>
          ) : (
            current.canSubmit && (
              <form
                className="grid gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy) action.mutate('submit');
                }}
              >
                <p>
                  {ar
                    ? 'يراجع المسؤول الرئيسي طلبك قبل منح الصلاحية.'
                    : 'The primary administrator must approve your request before you get access.'}
                </p>
                <label>
                  {ar ? 'سبب الطلب (اختياري)' : 'Reason for access (optional)'}
                  <textarea
                    className="mt-1 block w-full rounded-lg border border-slate-400 p-2"
                    dir="auto"
                    maxLength={2000}
                    value={reason}
                    disabled={busy}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
                <button type="submit" className={button} disabled={busy}>
                  {ar ? 'إرسال الطلب' : 'Submit request'}
                </button>
              </form>
            )
          )}
        </>
      )}
      {action.isError && (
        <p role="alert">
          {ar
            ? 'تعذّر تأكيد الإجراء. تحقّق من حالة الطلب.'
            : 'Could not confirm this action. Check the request status.'}
        </p>
      )}
    </div>
  );
}
