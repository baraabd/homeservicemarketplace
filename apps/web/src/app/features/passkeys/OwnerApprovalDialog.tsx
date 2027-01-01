import { useLayoutEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';
import {
  ApprovalCancelled,
  connectOwnerPrompt,
  type ApprovalPrompt,
} from '../../../lib/owner-approval';
import { decisionTitle, passkeyError, unsupported } from './passkey-copy';
import { setupLink } from './passkey-route';
import '../staff/staff.css';
import './passkeys.css';

interface Pending {
  prompt: ApprovalPrompt;
  finish: (approval?: string) => void;
  busy: boolean;
}

// One prompt at a time. Never queue a second administrative decision behind
// the one being reviewed, and never approve it from the first signature.
export default function OwnerApprovalDialog() {
  const active = useRef<Pending | null>(null);
  const [pending, setPending] = useState<Pending>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  useLayoutEffect(() => {
    const cancel = () => active.current?.finish();
    const disconnect = connectOwnerPrompt(
      (prompt, signal) =>
        new Promise<string>((resolve, reject) => {
          if (active.current || signal?.aborted) return reject(new ApprovalCancelled());
          function finish(approval?: string) {
            if (active.current !== item) return;
            signal?.removeEventListener?.('abort', cancel);
            if (item.busy && !approval) WebAuthnAbortService.cancelCeremony();
            active.current = null;
            setPending(undefined);
            if (approval) resolve(approval);
            else reject(new ApprovalCancelled());
          }
          const item = { prompt, busy: false, finish };
          active.current = item;
          signal?.addEventListener?.('abort', cancel, { once: true });
          setIssue('');
          setBusy(false);
          setPending(item);
        }),
    );
    window.addEventListener('pagehide', cancel);
    window.addEventListener('popstate', cancel);
    return () => {
      disconnect();
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('popstate', cancel);
      cancel();
    };
  }, []);

  if (!pending) return null;
  const { prompt, finish } = pending;
  const ar = document.documentElement.lang === 'ar';
  const dark = document.querySelector('.dark, .staff-dark') !== null;
  const setup = prompt.kind === 'setup';
  const available = window.isSecureContext && browserSupportsWebAuthn();
  const close = () => finish();
  async function sign(item: Pending) {
    if (item.prompt.kind !== 'confirm' || item.busy || active.current !== item) return;
    item.busy = true;
    setBusy(true);
    try {
      const response = await startAuthentication({ optionsJSON: item.prompt.options });
      if (active.current !== item) return;
      const approval = await item.prompt.verify(response);
      item.finish(approval);
    } catch (error) {
      if (active.current !== item) return;
      item.busy = false;
      setBusy(false);
      setIssue(passkeyError(error, ar));
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="staff-overlay pk-overlay" />
        <Dialog.Content
          dir={ar ? 'rtl' : 'ltr'}
          lang={ar ? 'ar' : 'en'}
          className={'staff-ui st-stack pk-dialog' + (dark ? ' staff-dark' : '')}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          <span className="st-avatar">
            <KeyRound aria-hidden size={23} />
          </span>
          <Dialog.Title>
            {setup
              ? ar
                ? 'سجّل مفتاح مرور أولًا'
                : 'Set up a passkey first'
              : ar
                ? 'تأكيد الإجراء'
                : 'Confirm this action'}
          </Dialog.Title>
          {prompt.kind === 'confirm' && (
            <div className="st-inset">
              <strong>{decisionTitle(prompt.action, ar)}</strong>
              <bdi dir="ltr" className="pk-route">
                {prompt.action}
              </bdi>
            </div>
          )}
          <Dialog.Description>
            {setup
              ? ar
                ? 'لم يُنفّذ الطلب. أضف مفتاحًا في قسم الفريق والصلاحيات ثم أعد المحاولة.'
                : 'Your request was not submitted. Add a passkey in Team & permissions, then try again.'
              : ar
                ? 'تحقّق من هويتك على جهازك لاعتماد هذا الإجراء مرة واحدة. إذا لم تطلبه، اختر إلغاء.'
                : 'Verify on your device to approve this action once. Cancel if you did not request it.'}
          </Dialog.Description>
          {!available && !setup && <p role="alert">{unsupported(ar)}</p>}
          {issue && (
            <div role="alert" className="st-notice st-bad">
              {issue}
            </div>
          )}
          <div className="st-line pk-actions">
            <button type="button" className="st-btn" onClick={close}>
              {issue ? (ar ? 'إغلاق' : 'Close') : ar ? 'إلغاء' : 'Cancel'}
            </button>
            {setup ? (
              <a className="st-btn st-main" href={setupLink} onClick={close}>
                {ar ? 'إعداد مفتاح المرور' : 'Set up passkey'}
              </a>
            ) : (
              !issue &&
              available && (
                <button
                  type="button"
                  className="st-btn st-main"
                  disabled={busy}
                  onClick={() => void sign(pending)}
                >
                  {busy
                    ? ar
                      ? 'جارٍ التحقق…'
                      : 'Verifying…'
                    : ar
                      ? 'التحقق بمفتاح المرور'
                      : 'Verify with passkey'}
                </button>
              )
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
