import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import {
  ApprovalCancelled,
  connectOwnerPrompt,
  type ApprovalPrompt,
} from '../../../lib/owner-approval';
import { deviceTimeoutMs, runDeviceVerification } from './device-verification';
import { decisionTitle, passkeyError, unsupported } from './passkey-copy';
import { setupLink } from './passkey-route';
import '../staff/staff.css';
import './passkeys.css';

interface Pending {
  prompt: ApprovalPrompt;
  finish: (approval?: string) => void;
  expiresAt: number;
  attempt?: AbortController;
}

type Stage = 'review' | 'device' | 'server' | { issue: string };

function instructions(stage: Stage, ar: boolean) {
  switch (stage) {
    case 'review':
      return ar
        ? 'أنت من يؤكّد هذا الإجراء مرة واحدة في نافذة الأمان على جهازك. إذا لم تطلبه، اختر «إلغاء».'
        : 'You approve this action once in the security prompt on your device. Cancel if you did not request it.';
    case 'device':
      return ar
        ? 'أكّد هويتك في نافذة الأمان على جهازك بالبصمة أو رمز قفل الجهاز أو مفتاح الأمان. إذا لم تظهر النافذة، ألغِ الطلب ثم أعد المحاولة.'
        : 'Use your fingerprint, device PIN or security key in the security prompt on your device. If the prompt is missing, cancel and try again.';
    case 'server':
      return ar
        ? 'استجاب جهازك. يتحقّق الخادم من مفتاح المرور قبل تنفيذ الإجراء.'
        : 'Your device responded. The server is checking your passkey before the action can proceed.';
    default:
      return ar ? 'لم يُعتمد هذا الإجراء.' : 'This action was not approved.';
  }
}

// One prompt at a time. Never queue a second administrative decision behind
// the one being reviewed, and never approve it from the first signature.
export default function OwnerApprovalDialog() {
  const active = useRef<Pending | null>(null);
  const [pending, setPending] = useState<Pending>();
  const [stage, setStage] = useState<Stage>('review');
  const ar = document.documentElement.lang === 'ar';
  useLayoutEffect(() => {
    const cancel = () => active.current?.finish();
    const disconnect = connectOwnerPrompt(
      (prompt, signal) =>
        new Promise<string>((resolve, reject) => {
          if (active.current || signal?.aborted) return reject(new ApprovalCancelled());
          const abort = () => finish();
          function finish(approval?: string) {
            if (active.current !== item) return;
            signal?.removeEventListener?.('abort', abort);
            active.current = null;
            if (!approval) item.attempt?.abort();
            setPending(undefined);
            if (approval) resolve(approval);
            else reject(new ApprovalCancelled());
          }
          const item: Pending = {
            prompt,
            expiresAt:
              prompt.kind === 'confirm' ? Date.now() + deviceTimeoutMs(prompt.options.timeout) : 0,
            finish,
          };
          active.current = item;
          signal?.addEventListener?.('abort', abort, { once: true });
          setStage('review');
          setPending(item);
        }),
    );
    window.addEventListener('pagehide', cancel);
    window.addEventListener('popstate', cancel);
    window.addEventListener('hashchange', cancel);
    return () => {
      disconnect();
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('popstate', cancel);
      window.removeEventListener('hashchange', cancel);
      cancel();
    };
  }, []);

  // Time spent reading the request is part of the server challenge lifetime.
  useEffect(() => {
    if (pending?.prompt.kind !== 'confirm' || stage !== 'review') return;
    const timer = window.setTimeout(
      () => {
        if (active.current === pending && !pending.attempt) {
          setStage({
            issue: passkeyError(new DOMException('Challenge expired', 'TimeoutError'), ar),
          });
        }
      },
      Math.max(0, pending.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [pending, stage, ar]);

  if (!pending) return null;
  const { prompt, finish } = pending;
  const dark = document.querySelector('.dark, .staff-dark') !== null;
  const setup = prompt.kind === 'setup';
  const available = window.isSecureContext && browserSupportsWebAuthn();
  const issue = typeof stage === 'object' ? stage.issue : '';
  const close = () => finish();

  async function sign(item: Pending) {
    const { prompt } = item;
    if (prompt.kind !== 'confirm' || item.attempt || active.current !== item) return;
    item.attempt = new AbortController();
    setStage('device');
    try {
      const response = await runDeviceVerification(
        () => startAuthentication({ optionsJSON: prompt.options }),
        item.attempt.signal,
        item.expiresAt - Date.now(),
      );
      if (active.current !== item) return;
      setStage('server');
      const approval = await prompt.verify(response);
      item.finish(approval);
    } catch (error) {
      if (active.current === item) setStage({ issue: passkeyError(error, ar) });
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
          <Dialog.Description role="status" aria-atomic="true">
            {setup
              ? ar
                ? 'لم يُنفّذ الطلب. أضف مفتاحًا في قسم الفريق والصلاحيات ثم أعد المحاولة.'
                : 'Your request was not submitted. Add a passkey in Team & permissions, then try again.'
              : instructions(stage, ar)}
          </Dialog.Description>
          {!available && !setup && !issue && <p role="alert">{unsupported(ar)}</p>}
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
                  disabled={stage !== 'review'}
                  onClick={() => void sign(pending)}
                >
                  {stage === 'device'
                    ? ar
                      ? 'أكّد على جهازك'
                      : 'Confirm on your device'
                    : stage === 'server'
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
