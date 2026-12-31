import { invitationTarget } from '../programs/programs';
import { trackGuestStep } from '../../../lib/seeker/guest-funnel';
import { lazy, useContext, useEffect, useRef, useState } from 'react';
import { RequestEntryContext } from '../landing/request-entry';
import { CUSTOMER_ROUTES } from '../../components/home/home-paths';
import { generatePath, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { FilePenLine, Trash2 } from 'lucide-react';
import { useAuth } from '../../../lib/auth-provider';
import { isTechnicalOnlySession } from '../../../lib/technical-access';
import { deriveDisplayName } from '../../../lib/use-auth-identity';
import { AsyncBoundary } from '../../AsyncBoundary';
import { useRootContext, type RootContext } from '../../Root';
import { useLang } from '../../i18n/LanguageContext';
import { useGuestDraft } from './useGuestDraft';
import type { GuestDraft } from './draft';

const Wizard = lazy(() =>
  import('../../components/wizard/JobWizardModal').then((m) => ({ default: m.JobWizardModal })),
);

function useDeviceResume(
  seed: GuestDraft | null | undefined,
  ready: boolean,
  resume: (draft: GuestDraft) => void,
) {
  const { state } = useLocation();
  const entry = useContext(RequestEntryContext);
  useEffect(() => {
    if (!ready || !seed || !state?.resumeDevice || !entry) return;
    if (entry.takeDevice(state.resumeDevice) === seed.id) resume(seed);
  }, [entry, ready, resume, seed, state]);
}

export default function ExploreLayout() {
  const { user, isLoading } = useAuth();
  const { isOffline } = useRootContext();
  const ar = useLang().lang === 'ar';
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const pro = pathname === '/explore/pro';
  const home = pro ? invitationTarget(search) : pathname.replace(/^\/explore/, '/home') + search;
  const draft = useGuestDraft(!pro);
  const { seed } = draft;
  const [active, setActive] = useState<GuestDraft | null>(null);
  const [replacement, setReplacement] = useState<GuestDraft | null>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const blocked = user?.customerRoleRevoked || isTechnicalOnlySession(user?.roles);
  const owned = Boolean(user && user.id === seed?.ownerId && !blocked && !pro);
  useEffect(() => {
    if (!isLoading && !user && !pro) trackGuestStep('explore');
  }, [isLoading, user, pro]);
  const start = (next: GuestDraft) => {
    trackGuestStep('service');
    draft.start(next);
    setActive(next);
  };
  useDeviceResume(
    seed,
    !isLoading && !pro && !blocked && !active && seed?.ownerId === (user?.id ?? null),
    start,
  );
  if ((isLoading && !active) || (!pro && seed === undefined))
    return (
      <div role="status" className="p-6 text-center">
        {ar ? 'جارٍ التحميل…' : 'Loading…'}
      </div>
    );
  if (
    user &&
    (blocked ||
      (!active && !owned) ||
      (active && verifyingId !== active.id && active.ownerId !== user.id))
  ) {
    return <Navigate to={home} replace />;
  }
  if (active?.ownerId && active.ownerId !== user?.id) return <Navigate to="/home" replace />;

  const openWizard: RootContext['openWizard'] = (
    service,
    categoryId = null,
    target,
    initialNotes,
  ) => {
    if (
      seed &&
      seed.ownerId === null &&
      seed.categoryId === categoryId &&
      seed.service === service &&
      (!initialNotes || seed.initialNotes === initialNotes) &&
      seed.target?.handle === target?.handle
    ) {
      start(seed);
      return;
    }
    const next = {
      service,
      categoryId,
      target,
      initialNotes,
      ownerId: null,
      id: crypto.randomUUID(),
    };
    if (!seed) return start(next);
    setReplacement(next);
    confirm.current?.showModal();
  };
  const guestNotice =
    seed && (!seed.ownerId || owned) ? (
      <div className="mx-4 my-3 flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-2 text-slate-950">
        <button
          type="button"
          className="flex min-h-12 flex-1 items-center gap-3 rounded-xl px-2 text-start text-sm font-bold"
          data-testid="resume-guest-request"
          onClick={() => start(seed)}
        >
          <FilePenLine size={20} aria-hidden />
          <span>
            {ar ? 'متابعة طلبك' : 'Continue your request'}
            <span className="block text-xs font-medium text-slate-600">
              {draft.storageFailed
                ? ar
                  ? 'متاح الآن فقط'
                  : 'Available in this view only'
                : ar
                  ? 'مسودة على هذا الجهاز'
                  : 'Draft on this device'}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label={ar ? 'حذف المسودة' : 'Delete draft'}
          className="grid size-11 place-items-center rounded-xl text-slate-700"
          onClick={() => {
            setReplacement(null);
            confirm.current?.showModal();
          }}
        >
          <Trash2 size={18} />
        </button>
      </div>
    ) : null;
  // Only an OTP challenge completed by this mounted checkout can claim its
  // anonymous draft. An unrelated session in another tab cannot adopt it.
  const context: RootContext = { isOffline, openWizard, guestNotice };
  return (
    <>
      <div
        className="flex flex-1 flex-col"
        ref={(element) => {
          if (element) element.inert = Boolean(active);
        }}
      >
        {owned ? (
          <main className="m-auto w-full p-5">
            {guestNotice}
            <button
              className="min-h-11 w-full text-sm font-bold"
              onClick={() => navigate('/home', { replace: true })}
            >
              {ar ? 'العودة للرئيسية' : 'Go to home'}
            </button>
          </main>
        ) : (
          <Outlet context={context} />
        )}
      </div>
      <dialog
        ref={confirm}
        aria-labelledby="guest-draft-title"
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/50"
      >
        <h2 id="guest-draft-title" className="text-lg font-extrabold">
          {replacement
            ? ar
              ? 'لديك طلب غير مكتمل'
              : 'You have an unfinished request'
            : ar
              ? 'حذف المسودة؟'
              : 'Delete draft?'}
        </h2>
        <p className="my-3 text-sm leading-6 text-slate-600">
          {ar
            ? 'ستُحذف تفاصيل الطلب وصوره من هذا الجهاز.'
            : 'The request details and attachments will be removed from this device.'}
        </p>
        <div className="grid gap-2">
          <button
            type="button"
            className="min-h-11 rounded-xl bg-slate-100 font-bold"
            onClick={() => {
              confirm.current?.close();
              if (replacement && seed) start(seed);
            }}
          >
            {replacement ? (ar ? 'متابعة المسودة' : 'Resume draft') : ar ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="button"
            className="min-h-11 rounded-xl font-bold text-red-700"
            onClick={() => {
              confirm.current?.close();
              if (replacement) start(replacement);
              else draft.discard();
            }}
          >
            {replacement
              ? ar
                ? 'حذف المسودة وبدء طلب جديد'
                : 'Discard and start a new request'
              : ar
                ? 'حذف المسودة'
                : 'Delete draft'}
          </button>
          {replacement && (
            <button
              type="button"
              className="min-h-11 rounded-xl"
              onClick={() => confirm.current?.close()}
            >
              {ar ? 'إلغاء' : 'Cancel'}
            </button>
          )}
        </div>
      </dialog>
      {active && (
        <div className="fixed inset-0 z-50 mx-auto h-dvh max-w-[430px]">
          <AsyncBoundary
            error={
              <button className="w-full bg-white p-6" onClick={() => setActive(null)}>
                {ar ? 'تعذّر فتح الطلب. عودة' : 'Unable to open request. Go back'}
              </button>
            }
          >
            <Wizard
              key={active.id}
              service={active.service}
              target={active.target}
              categoryId={active.categoryId}
              isOpen
              ownerId={active.ownerId ?? undefined}
              requester={{
                displayName: user ? deriveDisplayName(user) : '',
                isProvider: user?.roles?.includes('provider') ?? false,
              }}
              guest={{
                draft: active,
                save: draft.save,
                flush: draft.flush,
                saveForReload: draft.saveForReload,
                discard: draft.discard,
                storageFailed: draft.storageFailed,
                rememberAttempt: draft.rememberAttempt,
                verification: (pending, ownerId) => {
                  setVerifyingId((current) =>
                    pending ? active.id : current === active.id ? null : current,
                  );
                  if (ownerId) {
                    draft.bind(active.id, ownerId);
                    setActive((current) =>
                      current?.id === active.id ? { ...current, ownerId } : current,
                    );
                  }
                },
              }}
              onViewRequest={(requestId) => {
                // Keep the verified editor mounted until the protected route takes over.
                // Clearing it first would let the signed-in redirect win the navigation.
                draft.pause();
                navigate(generatePath(CUSTOMER_ROUTES.bids, { requestId, bidId: null }), {
                  replace: true,
                });
              }}
              onClose={() => {
                draft.pause();
                setActive(null);
                if (user && !seed) navigate('/home', { replace: true });
              }}
            />
          </AsyncBoundary>
        </div>
      )}
    </>
  );
}
