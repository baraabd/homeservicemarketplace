import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import type { StaffActionInput, StaffActionResult } from '@homeservicemarketplace/contracts';
import { api } from '../../../lib/api';
import { useLang } from '../../i18n/LanguageContext';
import { Failure, Waiting, WorkSheet } from './shared';
import { WorkFields } from './WorkFields';
import { ActionFields } from './ActionFields';
import { selectedInput, type Selection } from './action-input';
import { workCommand } from './staff-api';
import { localTime, workAction } from './staff-copy';

function Receipt({ id, onLoad }: { id: string; onLoad: () => void }) {
  const ar = useLang().lang === 'ar';
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let objectUrl: string | undefined;
    const controller = new AbortController();
    void api
      .get<Blob>('/v1/staff/work/receipts/' + encodeURIComponent(id), {
        responseType: 'blob',
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!['image/jpeg', 'image/webp', 'image/png'].includes(data.type) || !data.size) {
          setFailed(true);
          return;
        }
        objectUrl = URL.createObjectURL(data);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  if (failed)
    return (
      <p role="alert" className="st-notice st-bad">
        {ar ? 'تعذّر عرض الإيصال بأمان.' : 'This receipt cannot be displayed safely.'}
      </p>
    );
  return url ? (
    <img
      className="st-preview"
      alt={ar ? 'إيصال الدفع' : 'Payment receipt'}
      src={url}
      onLoad={onLoad}
      onError={() => setFailed(true)}
    />
  ) : (
    <Waiting />
  );
}

function Result({ data, onClose }: { data: StaffActionResult; onClose: () => void }) {
  const ar = useLang().lang === 'ar';
  return (
    <div className="st-body st-stack">
      <div className="st-notice" role="status">
        {data.expiresAt
          ? (ar ? 'ينتهي الإذن في ' : 'Access expires at ') + localTime(data.expiresAt, ar)
          : ar
            ? 'تمّ الإجراء.'
            : 'Action completed.'}
      </div>
      {data.fields && <WorkFields fields={data.fields} />}
      <button type="button" className="st-btn" onClick={onClose}>
        {ar ? 'تم' : 'Done'}
      </button>
    </div>
  );
}

export default function WorkAction({
  selection,
  stale,
  onClose,
  onDone,
}: {
  selection: Selection;
  stale: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { action, item } = selection;
  const ar = useLang().lang === 'ar';
  const [inspected, setInspected] = useState(false);
  const [pending, setPending] = useState<StaffActionInput>();
  const [invalid, setInvalid] = useState(false);
  const inFlight = useRef(false);
  const [deadline, setDeadline] = useState<number>();
  const mutation = useMutation({
    mutationFn: workCommand,
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    onSuccess(data) {
      if (action === 'ticket_context') {
        const expires = Date.parse(data.expiresAt ?? '');
        if (!Number.isFinite(expires) || expires <= Date.now()) return onClose();
        setDeadline(Math.min(expires, Date.now() + 600_000));
      } else if (!data.fields?.length) onDone();
    },
    onSettled() {
      inFlight.current = false;
    },
  });
  const result = mutation.data;
  useEffect(() => {
    if (!deadline) return;
    const timeout = window.setTimeout(onClose, Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [deadline, onClose]);
  const receipt = action === 'inspect' || action === 'approve';
  const privateView = receipt || action === 'ticket_context';
  const title = workAction[action][ar ? 0 : 1];
  useEffect(() => {
    if (!privateView) return;
    const hide = () => {
      if (document.visibilityState === 'hidden') onClose();
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [privateView, onClose]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (inFlight.current || stale || action === 'inspect' || (receipt && !inspected)) return;
    if (!pending) {
      const body = selectedInput(selection, e.currentTarget);
      const reason = body.data?.reason;
      if (
        (typeof reason === 'string' && reason.length < 12) ||
        Object.values(body.data ?? {}).some((v) => typeof v === 'string' && !v.length)
      ) {
        setInvalid(true);
        return;
      }
      setInvalid(false);
      setPending(body);
      return;
    }
    inFlight.current = true;
    mutation.mutate(pending);
  }
  return (
    <WorkSheet
      title={title}
      subtitle={item?.title ?? (ar ? 'سجل جديد' : 'New record')}
      busy={mutation.isPending}
      onClose={result && action === 'create_link' ? onDone : onClose}
    >
      {result && action === 'ticket_context' && !deadline ? (
        <p role="alert" className="st-body">
          {ar ? 'انتهى الإذن المؤقت.' : 'Temporary access expired.'}
        </p>
      ) : stale && privateView ? (
        <p className="st-body" role="alert">
          {ar ? 'أُغلق العرض بعد تغير السجل.' : 'The preview closed because the record changed.'}
        </p>
      ) : result ? (
        <Result data={result} onClose={action === 'create_link' ? onDone : onClose} />
      ) : (
        <form className="st-form" onSubmit={submit}>
          <div className="st-body st-stack">
            {item && <p dir="auto">{item.subtitle}</p>}
            {item && action !== 'save_draft' && !!item.fields.length && (
              <WorkFields fields={item.fields} />
            )}
            {receipt && item && <Receipt id={item.id} onLoad={() => setInspected(true)} />}
            <fieldset className="st-stack" disabled={!!pending || mutation.isPending || stale}>
              <ActionFields {...selection} />
            </fieldset>
            {invalid && (
              <p role="alert" className="st-notice st-bad">
                {ar
                  ? 'أكمل الحقول دون ترك فراغات فقط. راجع طول النص المطلوب.'
                  : 'Fill every required field with text and check the minimum length.'}
              </p>
            )}
            {pending && (
              <div className="st-notice" role="status">
                {ar ? 'راجع البيانات ثم أكّد الإجراء.' : 'Check the details before confirming.'}
              </div>
            )}
            {stale && (
              <div className="st-notice st-bad" role="alert">
                {ar
                  ? 'تغيّر السجل. احتفظ بنصك وأعد فتحه من القائمة.'
                  : 'The record changed. Keep a copy of your draft and reopen it from the list.'}
              </div>
            )}
            {mutation.isError && <Failure error={mutation.error} />}
          </div>
          <footer className="st-line">
            <button
              className="st-btn"
              type="button"
              disabled={mutation.isPending}
              onClick={() => {
                if (pending && !stale) {
                  setPending(undefined);
                  mutation.reset();
                } else onClose();
              }}
            >
              {pending && !stale ? (ar ? 'تعديل' : 'Edit') : ar ? 'إغلاق' : 'Close'}
            </button>
            {action !== 'inspect' && (
              <button
                type="submit"
                className="st-btn st-main"
                disabled={
                  stale || mutation.isPending || mutation.isError || (receipt && !inspected)
                }
              >
                <ShieldCheck size={17} />
                {pending ? (ar ? 'تأكيد الإجراء' : 'Confirm action') : ar ? 'مراجعة' : 'Review'}
              </button>
            )}
          </footer>
        </form>
      )}
    </WorkSheet>
  );
}
