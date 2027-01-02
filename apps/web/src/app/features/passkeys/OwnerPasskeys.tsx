import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { Fingerprint, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  browserSupportsWebAuthn,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { api, getCsrfToken } from '../../../lib/api';
import { OWNER_KEYS_PATH, ApprovalCancelled } from '../../../lib/owner-approval';
import { authRequestScope } from '../../../lib/auth-session-boundary';
import { useLang } from '../../i18n/LanguageContext';
import { useAdminSignOut } from '../../components/admin/useAdminSignOut';
import { localTime } from '../staff/staff-copy';
import { passkeyError, reauthenticate, unsupported } from './passkey-copy';
import { deviceTimeoutMs, runDeviceVerification } from './device-verification';
import { RegistrationStep } from './RegistrationStep';
import './passkeys.css';

const REQUEST_MS = 15_000;
type Phase = 'preparing' | 'device' | 'saving' | 'removing';

interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface KeyStatus {
  required: boolean;
  canRegisterFirst: boolean;
  keys: Passkey[];
}

interface Registration {
  challengeId: string;
  options: PublicKeyCredentialCreationOptionsJSON;
}

interface PendingRegistration extends Registration {
  expiresAt: number;
  scope: string;
  csrf: string | undefined;
}

function readKeys(id: string) {
  return {
    queryKey: ['owner-passkeys', id],
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const { data } = await api.get<KeyStatus>(OWNER_KEYS_PATH, { signal, timeout: REQUEST_MS });
      if (!Array.isArray(data?.keys)) throw new Error('Passkey list unavailable');
      return data;
    },
  };
}

function NewLogin() {
  const ar = useLang().lang === 'ar';
  const { signOut, signingOut, signOutError } = useAdminSignOut();
  return (
    <div className="st-inset st-line">
      <p className="st-fill">{reauthenticate(ar)}</p>
      <button type="button" className="st-btn" disabled={signingOut} onClick={() => void signOut()}>
        {ar ? 'تسجيل الخروج لتجديد التحقق' : 'Sign out to verify again'}
      </button>
      {signOutError && <p role="alert">{ar ? 'تعذّر تسجيل الخروج.' : 'Could not sign out.'}</p>}
    </div>
  );
}

function ManageKeys({ status, refresh }: { status: KeyStatus; refresh: () => void }) {
  const ar = useLang().lang === 'ar';
  const [name, setName] = useState('');
  const [registration, setRegistration] = useState<PendingRegistration>();
  const [result, setResult] = useState<{ ok: boolean; message: string }>();
  const [phase, setPhase] = useState<Phase>();
  const busy = phase !== undefined;
  const active = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const first = status.keys.length === 0;
  const valid = /^[\p{L}\p{M}\p{N} ._()-]{1,64}$/u.test(name.trim());
  const supported = window.isSecureContext && browserSupportsWebAuthn();

  useEffect(() => {
    function discard() {
      active.current?.abort();
      active.current = null;
    }
    function onPageHide() {
      discard();
      setRegistration(undefined);
      setPhase(undefined);
    }
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      discard();
    };
  }, []);

  useEffect(() => {
    if (!registration || busy) return;
    const timer = window.setTimeout(
      () => {
        if (active.current) return;
        setRegistration(undefined);
        setResult({ ok: false, message: passkeyError(new DOMException('', 'TimeoutError'), ar) });
      },
      Math.max(0, registration.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [registration, ar, busy]);

  function cancelRegistration() {
    if (busy && phase !== 'device') return;
    active.current?.abort();
    active.current = null;
    setRegistration(undefined);
    setPhase(undefined);
    setResult(undefined);
    window.requestAnimationFrame(() => input.current?.focus());
  }

  async function run(
    step: Exclude<Phase, 'saving'>,
    operation: (signal: AbortSignal) => Promise<string | void>,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase(step);
    setResult(undefined);
    try {
      const message = await operation(controller.signal);
      if (message && !controller.signal.aborted) {
        setResult({ ok: true, message });
        refresh();
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setRegistration(undefined);
        setResult({ ok: false, message: passkeyError(error, ar) });
        refresh();
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPhase(undefined);
      }
    }
  }

  function prepare(event: FormEvent) {
    event.preventDefault();
    if (!valid || registration) return;
    void run('preparing', async (signal) => {
      const scope = authRequestScope();
      const csrf = getCsrfToken();
      const { data } = await api.post<Registration>(
        OWNER_KEYS_PATH + '/register/options',
        { name: name.trim() },
        { signal, timeout: REQUEST_MS },
      );
      if (
        signal.aborted ||
        !data?.challengeId ||
        data.options?.authenticatorSelection?.userVerification !== 'required'
      )
        throw new ApprovalCancelled();
      setRegistration({
        ...data,
        expiresAt: Date.now() + deviceTimeoutMs(data.options.timeout),
        scope,
        csrf,
      });
    });
  }

  function create(request: PendingRegistration) {
    void run('device', async (signal) => {
      function check() {
        if (
          signal.aborted ||
          request.scope !== authRequestScope() ||
          request.csrf !== getCsrfToken()
        )
          throw new ApprovalCancelled();
      }
      check();
      const credential = await runDeviceVerification(
        () => startRegistration({ optionsJSON: request.options }),
        signal,
        request.expiresAt - Date.now(),
      );
      check();
      setPhase('saving');
      const { data } = await api.post<{ ok: boolean }>(
        OWNER_KEYS_PATH + '/register/verify',
        { challengeId: request.challengeId, response: credential },
        { signal, timeout: REQUEST_MS },
      );
      if (signal.aborted) return;
      if (!data?.ok) throw new Error('Registration unconfirmed');
      setName('');
      setRegistration(undefined);
      return ar
        ? 'تم تسجيل المفتاح. ستحتاج إليه لتأكيد القرارات الحساسة.'
        : 'Passkey added. Use it to confirm sensitive actions.';
    });
  }

  function remove(key: Passkey) {
    if (status.keys.length <= 1 || registration) return;
    void run('removing', async (signal) => {
      const { data } = await api.post<{ ok: boolean }>(
        OWNER_KEYS_PATH + '/' + encodeURIComponent(key.id) + '/remove',
        {},
        { signal, timeout: REQUEST_MS },
      );
      if (!data?.ok) throw new Error('Removal unconfirmed');
      return ar ? 'أُزيل المفتاح من حسابك.' : 'Passkey removed from your account.';
    });
  }

  return (
    <>
      <div className="st-line">
        <span className="st-avatar" aria-hidden>
          <Fingerprint size={24} />
        </span>
        <div className="st-fill">
          <h3>
            {first
              ? ar
                ? 'لم تسجّل مفتاح مرور بعد'
                : 'No passkeys yet'
              : ar
                ? 'مفاتيح المرور'
                : 'Passkeys'}
          </h3>
          <p>
            {first && status.required
              ? ar
                ? 'سجّل مفتاحًا لتتمكن من تأكيد القرارات الحساسة.'
                : 'Add a passkey before making sensitive decisions.'
              : ar
                ? 'أكّد قراراتك الحساسة ببصمة أو رمز جهازك أو بمفتاح أمان.'
                : 'Confirm sensitive actions with biometrics, your device PIN or a security key.'}
          </p>
        </div>
        <span className={'st-pill ' + (first ? 'status-INVITED' : 'status-ACTIVE')}>
          {ar ? 'المفاتيح المسجّلة' : 'Registered keys'}{' '}
          <bdi dir="ltr">{status.keys.length} / 5</bdi>
        </span>
      </div>
      {!first && (
        <ul className="st-inset">
          {status.keys.map((key) => (
            <li className="st-line pk-item" key={key.id}>
              <KeyRound size={18} aria-hidden />
              <div className="st-fill">
                <strong dir="auto">{key.name}</strong>
                <p>
                  {ar ? 'أُضيف' : 'Added'}{' '}
                  <time dateTime={key.createdAt}>{localTime(key.createdAt, ar)}</time>
                </p>
                <p>
                  {key.lastUsedAt ? (
                    <>
                      {ar ? 'آخر استخدام' : 'Last used'}{' '}
                      <time dateTime={key.lastUsedAt}>{localTime(key.lastUsedAt, ar)}</time>
                    </>
                  ) : ar ? (
                    'لم يُستخدم بعد'
                  ) : (
                    'Not used yet'
                  )}
                </p>
              </div>
              <button
                type="button"
                className="st-btn"
                aria-label={(ar ? 'إزالة ' : 'Remove ') + key.name}
                onClick={() => remove(key)}
                disabled={!supported || status.keys.length <= 1 || busy || !!registration}
              >
                <Trash2 size={16} aria-hidden />
                {ar ? 'إزالة' : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {status.keys.length === 1 && (
        <p>
          {ar
            ? 'أضف مفتاحًا احتياطيًا على جهاز آخر. لا يمكنك إزالة المفتاح الوحيد.'
            : 'Add a backup key on another device. Your last passkey cannot be removed.'}
        </p>
      )}
      {!supported ? (
        <p>{unsupported(ar)}</p>
      ) : registration ? (
        <RegistrationStep
          ar={ar}
          name={name.trim()}
          expiresAt={registration.expiresAt}
          phase={phase === 'saving' || phase === 'device' ? phase : 'ready'}
          create={() => create(registration)}
          cancel={cancelRegistration}
        />
      ) : first && !status.canRegisterFirst ? (
        <NewLogin />
      ) : status.keys.length < 5 ? (
        <form onSubmit={prepare} className="st-line pk-register">
          <label className="st-field st-fill">
            {ar ? 'اسم مفتاح المرور' : 'Passkey name'}
            <input
              ref={input}
              required
              maxLength={64}
              disabled={busy}
              autoComplete="off"
              dir="auto"
              placeholder={ar ? 'مثال، هاتف العمل' : 'Example, work phone'}
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-describedby={name && !valid ? 'pk-name-hint' : undefined}
            />
          </label>
          <button type="submit" className="st-btn st-main" disabled={busy || !valid}>
            <Plus aria-hidden size={16} />
            {ar ? 'إضافة مفتاح مرور' : 'Add passkey'}
          </button>
          {name && !valid && (
            <p id="pk-name-hint">
              {ar
                ? 'استخدم حروفًا أو أرقامًا واسمًا قصيرًا.'
                : 'Use a short name with letters or numbers.'}
            </p>
          )}
        </form>
      ) : (
        <p>{ar ? 'وصلت إلى حدّ خمسة مفاتيح.' : 'You have reached the five-key limit.'}</p>
      )}
      {phase === 'preparing' && (
        <p role="status">
          {ar ? 'جارٍ تجهيز طلب إنشاء المفتاح…' : 'Preparing your passkey request…'}
        </p>
      )}
      {phase === 'removing' && (
        <p role="status">
          {ar ? 'جارٍ معالجة طلب إزالة المفتاح…' : 'Processing your removal request…'}
        </p>
      )}
      {result && (
        <div
          role={result.ok ? 'status' : 'alert'}
          className={'st-notice' + (result.ok ? '' : ' st-bad')}
        >
          {result.message}
        </div>
      )}
    </>
  );
}

export function OwnerPasskeys({ id }: { id: string }) {
  const query = useQuery(readKeys(id));
  const ar = useLang().lang === 'ar';
  const panel = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === '#owner-passkeys') {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [hash]);
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label={ar ? 'حماية قرارات المسؤول الرئيسي' : 'Owner decision security'}
      className="st-note st-stack"
      id="owner-passkeys"
    >
      {query.isPending ? (
        <p role="status">{ar ? 'جارٍ التحقق من مفاتيح المرور…' : 'Checking passkeys…'}</p>
      ) : query.isError ? (
        <div className="st-line">
          <p>{ar ? 'تعذّر تحميل مفاتيح المرور.' : 'Could not load passkeys.'}</p>
          <button type="button" className="st-btn" onClick={() => void query.refetch()}>
            <RefreshCw size={16} aria-hidden />
            {ar ? 'تحديث المفاتيح' : 'Reload keys'}
          </button>
        </div>
      ) : (
        <ManageKeys key={id} status={query.data} refresh={() => void query.refetch()} />
      )}
    </section>
  );
}
