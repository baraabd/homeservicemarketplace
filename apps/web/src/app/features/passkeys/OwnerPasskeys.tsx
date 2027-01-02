import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { Fingerprint, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  browserSupportsWebAuthn,
  startRegistration,
  WebAuthnAbortService,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { api, getCsrfToken } from '../../../lib/api';
import { OWNER_KEYS_PATH, ApprovalCancelled } from '../../../lib/owner-approval';
import { authRequestScope } from '../../../lib/auth-session-boundary';
import { useLang } from '../../i18n/LanguageContext';
import { useAdminSignOut } from '../../components/admin/useAdminSignOut';
import { localTime } from '../staff/staff-copy';
import { passkeyError, reauthenticate, unsupported } from './passkey-copy';
import './passkeys.css';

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
      const { data } = await api.get<KeyStatus>(OWNER_KEYS_PATH, { signal });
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
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const enrolling = useRef(false);
  const first = status.keys.length === 0;
  const valid = /^[\p{L}\p{M}\p{N} ._()-]{1,64}$/u.test(name.trim());
  const supported = window.isSecureContext && browserSupportsWebAuthn();
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(
    () => () => {
      active.current?.abort();
      if (enrolling.current) WebAuthnAbortService.cancelCeremony();
    },
    [],
  );
  useEffect(() => {
    if (registration) confirm.current?.focus();
  }, [registration]);

  async function run(operation: (signal: AbortSignal) => Promise<string | void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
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
      active.current = null;
      setBusy(false);
    }
  }

  function prepare(event: FormEvent) {
    event.preventDefault();
    if (!valid || registration) return;
    void run(async (signal) => {
      const scope = authRequestScope();
      const csrf = getCsrfToken();
      const { data } = await api.post<Registration>(
        OWNER_KEYS_PATH + '/register/options',
        { name: name.trim() },
        { signal },
      );
      if (
        !data?.challengeId ||
        data.options?.authenticatorSelection?.userVerification !== 'required'
      )
        throw new ApprovalCancelled();
      setRegistration({ ...data, scope, csrf });
    });
  }

  function create(request: PendingRegistration) {
    void run(async (signal) => {
      function check() {
        if (
          signal.aborted ||
          request.scope !== authRequestScope() ||
          request.csrf !== getCsrfToken()
        )
          throw new ApprovalCancelled();
      }
      check();
      enrolling.current = true;
      // A fresh user gesture is important after approving a second key.
      const credential = await startRegistration({ optionsJSON: request.options }).finally(() => {
        enrolling.current = false;
      });
      check();
      const { data } = await api.post<{ ok: boolean }>(
        OWNER_KEYS_PATH + '/register/verify',
        { challengeId: request.challengeId, response: credential },
        { signal, timeout: 15_000 },
      );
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
    void run(async (signal) => {
      const { data } = await api.post<{ ok: boolean }>(
        OWNER_KEYS_PATH + '/' + encodeURIComponent(key.id) + '/remove',
        {},
        { signal },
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
      ) : first && !status.canRegisterFirst ? (
        <NewLogin />
      ) : registration ? (
        <div className="st-inset st-stack">
          <p>
            {ar ? 'أنشئ مفتاح المرور باسم' : 'Create the passkey named'}{' '}
            <strong dir="auto">{name.trim()}</strong>
          </p>
          <div className="st-line pk-actions">
            <button
              type="button"
              disabled={busy}
              className="st-btn"
              onClick={() => setRegistration(undefined)}
            >
              {ar ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              ref={confirm}
              disabled={busy}
              className="st-btn st-main"
              onClick={() => create(registration)}
            >
              <Fingerprint size={18} aria-hidden />
              {ar ? 'إنشاء مفتاح المرور' : 'Create passkey'}
            </button>
          </div>
        </div>
      ) : status.keys.length < 5 ? (
        <form onSubmit={prepare} className="st-line pk-register">
          <label className="st-field st-fill">
            {ar ? 'اسم مفتاح المرور' : 'Passkey name'}
            <input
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
      {busy && <p role="status">{ar ? 'بانتظار التأكيد…' : 'Waiting for confirmation…'}</p>}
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
        <ManageKeys status={query.data} refresh={() => void query.refetch()} />
      )}
    </section>
  );
}
