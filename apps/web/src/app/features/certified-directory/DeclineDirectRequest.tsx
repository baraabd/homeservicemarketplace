import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { providerQueryKeys } from '../../../lib/provider/query-keys';
import { useLang } from '../../i18n/LanguageContext';

export function DeclineDirectRequest({
  requestId,
  onDismiss,
}: {
  requestId: string;
  onDismiss: () => void;
}) {
  const ar = useLang().lang === 'ar';
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const mutation = useMutation({
    mutationFn: () =>
      api.post('/v1/me/directory/requests/' + encodeURIComponent(requestId) + '/decline'),
    retry: false,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: providerQueryKeys.availableRequests.root });
      onDismiss();
    },
  });
  if (!confirm)
    return (
      <button
        className="min-h-11 font-bold text-red-700 dark:text-red-300"
        onClick={() => setConfirm(true)}
      >
        {ar ? 'الاعتذار عن الطلب المباشر' : 'Decline private request'}
      </button>
    );
  return (
    <section className="rounded-xl border p-3 text-sm text-slate-900 dark:text-slate-100">
      <p>
        {ar
          ? 'سيُغلق الطلب ويتلقى العميل إشعارًا بذلك.'
          : 'This closes the request and notifies the customer.'}
      </p>
      {mutation.isError && (
        <p role="alert">
          {ar ? 'تعذّر إغلاق الطلب. حدّث القائمة.' : 'Unable to close. Refresh your requests.'}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <button
          className="min-h-11 px-2 font-semibold"
          disabled={mutation.isPending}
          onClick={() => setConfirm(false)}
        >
          {ar ? 'تراجع' : 'Back'}
        </button>
        <button
          className="min-h-11 px-2 font-bold text-red-700 dark:text-red-300"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {ar ? 'تأكيد الاعتذار' : 'Confirm decline'}
        </button>
      </div>
    </section>
  );
}
