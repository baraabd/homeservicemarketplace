import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { CircleAlert, LoaderCircle, LockKeyhole, RotateCw, Upload } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { ProviderVerificationRequirement } from '@homeservicemarketplace/contracts';

import { useLang } from '../../../i18n/LanguageContext';
import { Button } from '../../../components/ds/Button';
import { Badge } from '../../../components/ui/badge';
import { Skeleton } from '../../../components/ui/skeleton';
import { useProviderCapabilities } from '../../../hooks/provider/useProviderCapabilities';
import { useProviderProfile } from '../../../hooks/provider/useProviderProfile';
import { isProviderOnboardingV2Enabled } from '../../../../lib/feature-flags';
import {
  getVerificationCase,
  startVerificationCase,
  submitVerificationCase,
} from '../../../../lib/provider/provider-verification-api';
import {
  DOCUMENT_KIND_LABELS,
  SCAN_STATE_LABELS,
  NEXT_STEP_COPY,
  STATE_COPY,
  UI_COPY,
  reasonText,
} from '../copy/provider-verification-copy';
import { deriveVerificationView, verificationApplicationStep } from '../verification-view-state';
import { VERIFICATION_CASE_QUERY_KEY, verificationRefreshInterval } from '../verification-query';
import { useEvidenceUpload } from '../useEvidenceUpload';
import { VerificationAxisBadges } from './VerificationAxisBadges';

// Sprint 9B.11 — the provider's verification screen.
//
// docs/sprint-09b11/PROVIDER_VERIFICATION_EXPERIENCE.md
//
// This component RENDERS. It decides nothing: `deriveVerificationView` owns the
// precedence, and its own test proves all fourteen states are reachable and
// that a suspended provider is never shown an upload button.
//
// REUSED: `ds/Button`, `ui/{badge,progress,skeleton}`, `useLang`, the existing
// `useProviderProfile` query, and the reviewer surface's DOCUMENT_KIND_LABELS
// and SCAN_STATE_LABELS. The visual language — gradient header card, rounded
// corners, Cairo for Arabic — is lifted from ProviderStatusState so this screen
// belongs to the same app rather than looking like a bolt-on.

const CASE_KEY = VERIFICATION_CASE_QUERY_KEY;
const CAPS_KEY = ['provider', 'verification', 'capabilities'] as const;
const ACCEPTED = 'image/jpeg,image/png,application/pdf';

type ApplicationCorrection = 'profileRequired' | 'termsRequired' | 'profileAndTermsRequired';

/** Explain only the server's documented readiness blockers; never echo its prose. */
function applicationCorrectionFrom(error: unknown): ApplicationCorrection | null {
  if (
    !isAxiosError<{ error?: { code?: unknown; details?: { blockers?: unknown } } }>(error) ||
    error.response?.status !== 422 ||
    error.response.data?.error?.code !== 'VALIDATION_ERROR'
  ) {
    return null;
  }
  const blockers = error.response.data.error.details?.blockers;
  if (!Array.isArray(blockers)) return null;
  const codes = new Set(
    blockers.flatMap((blocker: unknown) =>
      blocker !== null && typeof blocker === 'object' && 'code' in blocker ? [blocker.code] : [],
    ),
  );
  const profile = codes.has('ONBOARDING_INCOMPLETE');
  const terms = codes.has('TERMS_NOT_ACCEPTED');
  return profile && terms
    ? 'profileAndTermsRequired'
    : profile
      ? 'profileRequired'
      : terms
        ? 'termsRequired'
        : null;
}

export function ProviderVerificationScreen() {
  const { lang, dir } = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const t = UI_COPY[lang];
  const onboardingV2 = isProviderOnboardingV2Enabled();
  const applicationHref = onboardingV2 ? '/provider/onboarding' : '/provider/profile';

  const capsQuery = useProviderCapabilities();
  // The case GET has the same MANAGE_VERIFICATION guard as its mutations.
  // Resolve this visit's capabilities first: a new applicant needs account
  // setup, not a forbidden case request that replaces that route with Retry.
  const canReadCase =
    capsQuery.isFetchedAfterMount &&
    capsQuery.isSuccess &&
    capsQuery.data.allowed.includes('MANAGE_VERIFICATION');
  const caseQuery = useQuery({
    queryKey: CASE_KEY,
    queryFn: getVerificationCase,
    enabled: canReadCase,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) => {
      if (!canReadCase || query.state.status === 'error') return false;
      return verificationRefreshInterval(query.state.data?.case);
    },
  });
  const profileQuery = useProviderProfile();

  const { send, progress, failure, clearFailure } = useEvidenceUpload(
    canReadCase ? caseQuery.data?.case?.id : undefined,
  );
  const [errorText, setErrorText] = useState<string | null>(null);
  const pendingTarget = useRef<{
    caseId: string;
    requirement: ProviderVerificationRequirement;
  } | null>(null);
  const [offline, setOffline] = useState(
    typeof navigator === 'undefined' ? false : !navigator.onLine,
  );
  const fileInput = useRef<HTMLInputElement>(null);

  // Offline is a first-class state here because this screen is mostly used on a
  // phone, often in a customer's home with poor signal, and a failed upload
  // that looks like a rejection is the worst possible misreading.
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: CASE_KEY });
    void qc.invalidateQueries({ queryKey: CAPS_KEY });
  };

  const startMut = useMutation({
    mutationFn: startVerificationCase,
    onMutate: () => setErrorText(null),
    onSuccess: invalidate,
    onError: () => setErrorText(t.startFailed),
  });
  const submitMut = useMutation({
    mutationFn: submitVerificationCase,
    onMutate: () => {
      setErrorText(null);
      clearFailure();
    },
    onSuccess: invalidate,
    onError: (error) => setErrorText(t[applicationCorrectionFrom(error) ?? 'submitFailed']),
  });

  const loading =
    !capsQuery.isFetchedAfterMount ||
    capsQuery.isLoading ||
    (canReadCase && (!caseQuery.isFetchedAfterMount || caseQuery.isLoading));
  const failed = capsQuery.isError || (canReadCase && caseQuery.isError);

  if (loading) {
    return (
      <section
        aria-busy="true"
        aria-label={STATE_COPY[lang].NOT_STARTED.title}
        dir={dir}
        className="space-y-3 p-5"
      >
        <span className="sr-only">{t.loading}</span>
        <Skeleton className="h-28 w-full rounded-3xl" />
        <Skeleton className="h-10 w-2/3 rounded-xl" />
      </section>
    );
  }

  if (failed) {
    return (
      <section aria-label={t.loadFailed} dir={dir} className="space-y-3 p-5">
        <p role="alert" className="text-sm text-destructive">
          {t.loadFailed}
        </p>
        <Button
          variant="secondary"
          tone="provider"
          onClick={() => {
            void capsQuery.refetch();
            // refetch() can execute even a disabled query. Never turn a retry
            // of unavailable capabilities into a forbidden evidence request.
            if (canReadCase && caseQuery.isError) void caseQuery.refetch();
          }}
        >
          {t.retry}
        </Button>
      </section>
    );
  }

  // A disabled query retains cached data. A withheld capability must remove
  // that data from this surface as well as stop further case requests.
  const verificationCase = canReadCase ? (caseQuery.data?.case ?? null) : null;
  const view = deriveVerificationView({
    capabilities: capsQuery.data ?? null,
    verificationCase,
    profile: profileQuery.data?.profile
      ? {
          verified: profileQuery.data.profile.verified,
          topPro: profileQuery.data.profile.topPro,
        }
      : null,
    // No server source for a paid tier on this surface yet. Threaded rather
    // than hard-coded so the badge is real the day one exists — see the doc.
    vip: false,
  });
  const capabilities = capsQuery.data;
  const needsProfile = capsQuery.data?.primaryReason === 'NO_PROVIDER_PROFILE';
  const canResumeApplication =
    view.state === 'ONBOARDING_INCOMPLETE' &&
    (needsProfile
      ? capsQuery.data?.nextActions.includes('COMPLETE_PROFILE')
      : capsQuery.data?.allowed.includes('COMPLETE_ONBOARDING'));
  const recoveryHref = needsProfile && onboardingV2 ? '/provider/activate' : applicationHref;
  const applicationNext = verificationApplicationStep(view, capabilities);
  const canOpenWorkspace =
    (view.state === 'VERIFIED_ACTIVE' || view.state === 'NOT_REQUIRED') &&
    capabilities?.allowed.includes('SUBMIT_BID');
  const noDocumentWorkAccess =
    view.state === 'NOT_REQUIRED' && capabilities?.primaryReason === 'NO_WORK_ACCESS';
  const canContactSupport =
    view.state === 'VERIFIED_NO_ACCESS' ||
    noDocumentWorkAccess ||
    (view.state === 'ACCOUNT_LOCKED' && capabilities?.nextActions.includes('CONTACT_SUPPORT')) ||
    (view.state === 'SUSPENDED' &&
      capabilities?.allowed.includes('APPEAL_DECISION') &&
      capabilities.nextActions.includes('APPEAL_DECISION'));
  const navigationHref = canResumeApplication
    ? recoveryHref
    : applicationNext
      ? applicationHref
      : canOpenWorkspace
        ? '/provider/jobs'
        : canContactSupport
          ? '/provider/support'
          : null;
  const copy = applicationNext
    ? NEXT_STEP_COPY[lang][applicationNext]
    : noDocumentWorkAccess
      ? NEXT_STEP_COPY[lang].workAccess
      : STATE_COPY[lang][view.state];
  const primaryLabel = canOpenWorkspace ? t.openWorkspace : copy.cta;

  function chooseFile({ kind, serviceCategoryId }: ProviderVerificationRequirement) {
    if (!verificationCase) return;
    pendingTarget.current = {
      caseId: verificationCase.id,
      requirement: { kind, serviceCategoryId },
    };
    fileInput.current?.click();
  }

  function primaryAction() {
    // Navigation recovers the application; it is not a document mutation and
    // must not require the very capability that application setup obtains.
    if (navigationHref) {
      navigate(navigationHref);
      return;
    }
    if (!view.canManageVerification || busy || offline) return;
    switch (view.state) {
      // Sprint 9B.24 — opening a NEW case is the answer to an expired one.
      // VERIFIED_NO_ACCESS is deliberately absent from this group: that
      // provider's documents still stand, and a new case would not restore
      // their permission to work.
      case 'NOT_STARTED':
      case 'REJECTED':
      case 'REVERIFICATION_REQUIRED':
        startMut.mutate();
        return;
      case 'READY_TO_SUBMIT':
        submitMut.mutate();
        return;
      case 'EVIDENCE_REQUIRED':
      case 'EVIDENCE_UNUSABLE':
      case 'CHANGES_REQUESTED': {
        const first = view.uploadTarget;
        // Never invent a document kind when the server supplied no target.
        if (!first) return;
        chooseFile(first);
        return;
      }
      default:
        return;
    }
  }

  const busy = startMut.isPending || submitMut.isPending || progress !== null;

  /**
   * Sprint 9B.24 — submitting is offered only when the SERVER offers it.
   *
   * `READY_TO_SUBMIT` is this client's reading of the evidence; whether the
   * case may actually move is the transition table's answer, and it now
   * travels on the case as `availableActions`. Gating on the derived state
   * alone is the second copy of a rule that case-transitions.ts exists to
   * prevent — it is how a surface offers a button the API answers with a 409.
   *
   * Both conditions, not either: the server's permission AND a local state
   * where pressing it means something.
   */
  const canSubmitCase =
    view.canManageVerification &&
    (view.state === 'READY_TO_SUBMIT' || view.state === 'CHANGES_REQUESTED') &&
    view.outstanding.length === 0 &&
    view.availableActions.includes('submit');

  /** Mount the programmatic picker only where uploading is permitted.
   * Visible Add/Replace buttons select the document target before opening it. */
  const canUpload =
    view.canManageVerification &&
    view.uploadTarget !== null &&
    (view.state === 'EVIDENCE_REQUIRED' ||
      view.state === 'EVIDENCE_UNUSABLE' ||
      view.state === 'CHANGES_REQUESTED');
  const canRunPrimaryAction =
    navigationHref !== null ||
    canUpload ||
    (view.canManageVerification &&
      (view.state === 'NOT_STARTED' ||
        view.state === 'REJECTED' ||
        view.state === 'REVERIFICATION_REQUIRED' ||
        (view.state === 'READY_TO_SUBMIT' && canSubmitCase)));
  const progressLabel =
    progress === 'preparing'
      ? t.uploadPreparing
      : progress === 'saving'
        ? t.uploadSaving
        : t.uploadSending;
  const retry = failure?.retry;
  const correctionRequested = verificationCase?.state === 'ACTION_REQUIRED';
  const submissionNeedsApplication =
    submitMut.isError && applicationCorrectionFrom(submitMut.error) !== null;
  const showApplicationReturn =
    view.state === 'PENDING_REVIEW' &&
    capsQuery.data?.primaryReason === 'ONBOARDING_INCOMPLETE' &&
    capsQuery.data.allowed.includes('COMPLETE_ONBOARDING');

  return (
    <section
      aria-label={copy.title}
      dir={dir}
      data-testid={`verification-${view.state}`}
      className="space-y-4 p-5"
      style={{ fontFamily: lang === 'ar' ? "'Cairo', 'Inter', sans-serif" : "'Inter', sans-serif" }}
    >
      {/* The headline card, in the Provider app's existing visual language. */}
      <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-700 px-5 py-6">
        <div className="absolute -top-6 -end-6 h-28 w-28 rounded-full bg-white/10" />
        <div className="relative">
          {/* aria-live so a provider using a screen reader hears the state
              CHANGE after an upload or a submit, rather than only on load. */}
          <h2
            className="text-white"
            style={{ fontSize: '18px', fontWeight: 800 }}
            aria-live="polite"
          >
            {copy.title}
          </h2>
          <p className="mt-1.5 text-white" style={{ fontSize: '13px', lineHeight: 1.55 }}>
            {copy.body}
          </p>
        </div>
      </header>

      {offline && (
        <p
          role="status"
          data-testid="verification-offline"
          className="text-sm text-muted-foreground"
        >
          {t.offline}
        </p>
      )}

      {errorText && (
        <div className="space-y-2">
          <p role="alert" data-testid="verification-error" className="text-sm text-destructive">
            {errorText}
          </p>
          {submissionNeedsApplication && (
            <a
              className="inline-flex min-h-11 items-center text-sm font-semibold underline"
              href={applicationHref}
            >
              {t.returnToApplication}
            </a>
          )}
        </div>
      )}

      {showApplicationReturn && (
        <div className="space-y-2 rounded-xl border p-3">
          <p role="status" className="text-sm">
            {t.applicationNext}
          </p>
          <a
            className="inline-flex min-h-11 items-center text-sm font-semibold underline"
            href={applicationHref}
          >
            {t.returnToApplication}
          </a>
        </div>
      )}

      <VerificationAxisBadges axes={view.axes} />

      {/* What the reviewer said, when there is something to act on. */}
      {(correctionRequested || view.state === 'REJECTED') && (
        <section aria-label={t.reasonHeading} className="rounded-xl border p-3">
          <h3 className="text-sm font-semibold">{t.reasonHeading}</h3>
          <p className="mt-1 text-sm" data-testid="verification-reason">
            {reasonText(lang, view.reasonCode)}
          </p>
        </section>
      )}

      {/* What is still needed. */}
      {view.outstanding.length > 0 && (
        <section aria-label={t.requirementsHeading} className="space-y-1">
          <h3 className="text-sm font-semibold">{t.requirementsHeading}</h3>
          <ul className="space-y-1" data-testid="verification-requirements">
            {view.outstanding.map((r, i) => (
              <li key={`${r.kind}-${r.serviceCategoryId ?? 'none'}-${i}`} className="text-sm">
                {DOCUMENT_KIND_LABELS[lang][r.kind]}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* What has been sent, and where each file stands. */}
      <section aria-label={t.documentsHeading} className="space-y-1">
        <h3 className="text-sm font-semibold">{t.documentsHeading}</h3>
        {(verificationCase?.documents ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="verification-no-documents">
            {t.noDocuments}
          </p>
        ) : (
          <ul className="space-y-2" data-testid="verification-documents">
            {(verificationCase?.documents ?? []).map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span>{DOCUMENT_KIND_LABELS[lang][d.kind]}</span>
                <Badge
                  variant={
                    d.scanState === 'CLEAN'
                      ? 'default'
                      : d.scanState === 'PENDING' || d.scanState === 'SCAN_FAILED'
                        ? 'secondary'
                        : 'destructive'
                  }
                  data-testid={`document-${d.id}`}
                  data-scan={d.scanState}
                >
                  {SCAN_STATE_LABELS[lang][d.scanState]}
                </Badge>
                {d.superseded && <span className="text-xs text-muted-foreground">↺</span>}
                {!d.superseded &&
                  d.scanState === 'SCAN_FAILED' &&
                  view.state !== 'SCAN_RETRY_PENDING' && (
                    <span className="basis-full text-xs text-muted-foreground">
                      {t.scanRetryNote}
                    </span>
                  )}
                {canUpload &&
                  !d.superseded &&
                  d.scanState !== 'PENDING' &&
                  d.scanState !== 'SCAN_FAILED' && (
                    <Button
                      variant="secondary"
                      tone="provider"
                      state={busy || offline ? 'disabled' : 'default'}
                      onClick={() => chooseFile(d)}
                    >
                      {t.replace}
                      <span className="sr-only">: {DOCUMENT_KIND_LABELS[lang][d.kind]}</span>
                    </Button>
                  )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canUpload && !busy && !retry && (
        <div className="flex items-start gap-2 text-sm leading-6 text-pv-muted">
          <LockKeyhole className="mt-1 shrink-0" size={16} aria-hidden="true" />
          <p>{t.uploadHint}</p>
        </div>
      )}

      {progress !== null && (
        <div
          data-testid="verification-progress"
          className="space-y-2 rounded-2xl bg-pv-surface-sunken p-4 text-pv-text"
        >
          <div className="flex items-center justify-between gap-2 text-sm font-medium">
            <span role="status">{progressLabel}</span>
            {typeof progress === 'number' ? (
              <bdi className="tabular-nums" aria-hidden="true">
                {new Intl.NumberFormat(lang, { style: 'percent' }).format(progress / 100)}
              </bdi>
            ) : (
              <LoaderCircle
                size={18}
                className="shrink-0 motion-safe:animate-spin"
                aria-hidden="true"
              />
            )}
          </div>
          {typeof progress === 'number' && (
            <div
              role="progressbar"
              aria-label={progressLabel}
              aria-valuenow={progress}
              className="h-2 overflow-hidden rounded-full bg-pv-border"
            >
              <div
                className="h-full rounded-full bg-pv-accent motion-safe:transition-[width]"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}
        </div>
      )}

      {canUpload && failure && (
        <div className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <div
            role="alert"
            data-testid="verification-error"
            className="flex items-start gap-2 text-sm leading-6"
          >
            <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>{t[failure.issue]}</p>
          </div>
          {retry && (
            <Button
              fullWidth
              tone="provider"
              state={busy || offline ? 'disabled' : 'default'}
              leadingIcon={<RotateCw size={16} aria-hidden="true" />}
              onClick={() => void send(retry)}
            >
              {retry.resume?.step === 'finalize' ? t.uploadResume : t.uploadRetry}
            </Button>
          )}
          {(failure.issue === 'uploadConflict' || failure.issue === 'uploadAlreadyComplete') && (
            <Button
              variant="secondary"
              fullWidth
              tone="provider"
              state={caseQuery.isFetching || offline ? 'disabled' : 'default'}
              onClick={() => void caseQuery.refetch()}
            >
              {t.refresh}
            </Button>
          )}
          {(failure.issue === 'uploadDifferentFile' || failure.issue === 'uploadStorageSetup') && (
            <Button
              variant="secondary"
              fullWidth
              tone="provider"
              onClick={() => navigate('/provider/support')}
            >
              {t.contactSupport}
            </Button>
          )}
        </div>
      )}

      {canUpload && (
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED}
          // Keyboard and assistive-technology users use the visible buttons,
          // which establish a document target before opening the file picker.
          hidden
          aria-label={t.uploadLabel}
          onChange={(e) => {
            const file = e.target.files?.[0];
            const target = pendingTarget.current;
            pendingTarget.current = null;
            e.target.value = '';
            if (!file || !target || target.caseId !== verificationCase?.id || busy || offline)
              return;
            setErrorText(null);
            void send({ ...target.requirement, file });
          }}
        />
      )}

      {/* Submission and resubmission both use the server's action list.
          Opening a case and uploading still require MANAGE_VERIFICATION. */}
      {primaryLabel && canRunPrimaryAction && (
        <Button
          variant={
            (canUpload && retry) || (view.state === 'CHANGES_REQUESTED' && canSubmitCase)
              ? 'secondary'
              : 'primary'
          }
          tone="provider"
          fullWidth
          leadingIcon={canUpload ? <Upload size={18} aria-hidden="true" /> : undefined}
          loadingLabel={t.submitting}
          state={
            progress !== null
              ? 'disabled'
              : busy
                ? 'loading'
                : offline && !navigationHref
                  ? 'disabled'
                  : 'default'
          }
          onClick={primaryAction}
        >
          {primaryLabel}
        </Button>
      )}
      {view.state === 'CHANGES_REQUESTED' && canSubmitCase && (
        <Button
          tone="provider"
          fullWidth
          loadingLabel={t.submitting}
          state={
            progress !== null ? 'disabled' : busy ? 'loading' : offline ? 'disabled' : 'default'
          }
          onClick={() => submitMut.mutate()}
        >
          {t.resubmit}
        </Button>
      )}
      {(view.state === 'SCANNING' ||
        view.state === 'SCAN_RETRY_PENDING' ||
        view.state === 'PENDING_REVIEW' ||
        view.state === 'UNAVAILABLE') && (
        <div className="space-y-2">
          <Button
            variant="secondary"
            tone="provider"
            fullWidth
            state={
              caseQuery.isFetching || capsQuery.isFetching
                ? 'loading'
                : offline
                  ? 'disabled'
                  : 'default'
            }
            onClick={() => {
              void capsQuery.refetch();
              if (canReadCase) void caseQuery.refetch();
            }}
          >
            {t.refresh}
          </Button>
          {(view.state === 'SCANNING' || view.state === 'SCAN_RETRY_PENDING') && (
            <Button
              variant="secondary"
              tone="provider"
              fullWidth
              onClick={() => navigate('/provider/support')}
            >
              {t.contactSupport}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
