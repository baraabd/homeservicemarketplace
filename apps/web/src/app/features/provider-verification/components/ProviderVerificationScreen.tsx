import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { useNavigate } from 'react-router';
import type { ProviderVerificationRequirement } from '@homeservicemarketplace/contracts';

import { useLang } from '../../../i18n/LanguageContext';
import { ProviderButton } from '../../provider-ui/primitives';
import { Progress } from '../../../components/ui/progress';
import { Skeleton } from '../../../components/ui/skeleton';
import { useProviderCapabilities } from '../../../hooks/provider/useProviderCapabilities';
import { useProviderProfile } from '../../../hooks/provider/useProviderProfile';
import { providerQueryKeys } from '../../../../lib/provider/query-keys';
import { isProviderOnboardingV2Enabled } from '../../../../lib/feature-flags';
import {
  getVerificationCase,
  startVerificationCase,
  submitVerificationCase,
  uploadEvidence,
} from '../../../../lib/provider/provider-verification-api';
import {
  NEXT_STEP_COPY,
  RENEWAL_COPY,
  STATE_COPY,
  UI_COPY,
  reasonText,
} from '../copy/provider-verification-copy';
import {
  canManageIdentityRenewal,
  canManageVerificationCase,
  canSubmitVerificationCase,
  deriveVerificationView,
  identityRenewalStep,
  verificationApplicationStep,
} from '../verification-view-state';
import { VERIFICATION_CASE_QUERY_KEY, verificationRefreshInterval } from '../verification-query';
import { IdentityRenewalHeader } from './IdentityRenewalHeader';
import { VerificationDocuments } from './VerificationDocuments';
import { VerificationAxisBadges } from './VerificationAxisBadges';

const CASE_KEY = VERIFICATION_CASE_QUERY_KEY;
const CAPS_KEY = providerQueryKeys.capabilities.get();
const ACCEPTED = ['image/jpeg', 'image/png', 'application/pdf'];

interface UploadSelection {
  caseId: string;
  target: ProviderVerificationRequirement;
}

function uploadError(error: unknown) {
  if (isAxiosError<{ error?: { details?: { reason?: unknown } } }>(error)) {
    const reason = error.response?.data?.error?.details?.reason;
    if (error.response?.status === 413 || reason === 'TOO_LARGE') return 'fileTooLarge';
    if (reason === 'DISALLOWED_FORMAT') return 'fileTypes';
  }
  return 'uploadFailed';
}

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

export function ProviderVerificationScreen({
  onBusyChange,
}: {
  onBusyChange?: (busy: boolean) => void;
}) {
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
    canManageVerificationCase(capsQuery.data);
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

  const [progress, setProgress] = useState<number | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const selection = useRef<UploadSelection | null>(null);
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

  // Keep the action busy until both server snapshots have caught up.
  const invalidate = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: CASE_KEY }),
      qc.invalidateQueries({ queryKey: CAPS_KEY }),
    ]);

  const startMut = useMutation({
    mutationFn: startVerificationCase,
    onMutate: () => setErrorText(null),
    onSuccess: invalidate,
    onError: () => setErrorText(t.startFailed),
  });
  const submitMut = useMutation({
    mutationFn: submitVerificationCase,
    onMutate: () => setErrorText(null),
    onSuccess: invalidate,
    onError: (error) => setErrorText(t[applicationCorrectionFrom(error) ?? 'submitFailed']),
  });

  const busy = startMut.isPending || submitMut.isPending || progress !== null;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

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
        <ProviderButton
          shape="onboarding"
          tone="secondary"
          onClick={() => {
            void capsQuery.refetch();
            // refetch() can execute even a disabled query. Never turn a retry
            // of unavailable capabilities into a forbidden evidence request.
            if (canReadCase && caseQuery.isError) void caseQuery.refetch();
          }}
        >
          {t.retry}
        </ProviderButton>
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
  const suspendedRenewal = canManageIdentityRenewal(capabilities);
  const renewalStep = identityRenewalStep(
    view,
    verificationCase?.isRenewal === true || suspendedRenewal,
  );
  const correctedRenewal = renewalStep === 'send' && view.state === 'CHANGES_REQUESTED';
  const renewalCopy = renewalStep
    ? RENEWAL_COPY[lang].states[correctedRenewal ? 'READY_TO_SUBMIT' : view.state]
    : null;
  const copy = applicationNext
    ? NEXT_STEP_COPY[lang][applicationNext]
    : noDocumentWorkAccess
      ? NEXT_STEP_COPY[lang].workAccess
      : (renewalCopy ?? STATE_COPY[lang][view.state]);
  const primaryLabel = canOpenWorkspace ? t.openWorkspace : correctedRenewal ? null : copy.cta;

  function chooseDocument(target: ProviderVerificationRequirement) {
    if (!verificationCase || !canUpload || busy || offline) return;
    selection.current = { caseId: verificationCase.id, target };
    fileInput.current?.click();
  }

  async function onFileChosen(file: File) {
    const selected = selection.current;
    selection.current = null;
    if (!selected || !canUpload || busy || offline) return;
    // The device picker may have been open while a focus refresh changed
    // the current case. Never transfer that selection to its successor.
    if (selected.caseId !== verificationCase?.id) {
      setErrorText(t.fileChanged);
      return;
    }
    if (!ACCEPTED.includes(file.type) || !file.size) {
      setErrorText(t.fileTypes);
      return;
    }
    setErrorText(null);
    setProgress(0);
    try {
      await uploadEvidence({
        file,
        kind: selected.target.kind,
        serviceCategoryId: selected.target.serviceCategoryId,
        onProgress: setProgress,
      });
      await invalidate();
    } catch (error) {
      setErrorText(t[uploadError(error)]);
    } finally {
      setProgress(null);
    }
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
        if (canSubmitCase) submitMut.mutate();
        return;
      case 'EVIDENCE_REQUIRED':
      case 'EVIDENCE_UNUSABLE':
      case 'CHANGES_REQUESTED': {
        const first = view.uploadTarget;
        // Never invent a document kind when the server supplied no target.
        if (!first) return;
        chooseDocument(first);
        return;
      }
      default:
        return;
    }
  }

  const canSubmitCase = canSubmitVerificationCase(view);
  const pendingLabel = startMut.isPending
    ? t.starting
    : progress !== null
      ? t.uploading
      : t.submitting;
  const refreshing = caseQuery.isFetching || capsQuery.isFetching;

  /** Mount the programmatic picker only where uploading is permitted.
   * Visible Add/Replace buttons select the document target before opening it. */
  const canUpload =
    view.canManageVerification &&
    view.uploadTarget !== null &&
    (view.state === 'EVIDENCE_REQUIRED' ||
      view.state === 'EVIDENCE_UNUSABLE' ||
      view.state === 'CHANGES_REQUESTED' ||
      (renewalStep === 'send' && view.state === 'READY_TO_SUBMIT' && canSubmitCase));
  const canRunPrimaryAction =
    navigationHref !== null ||
    (canUpload && view.state !== 'READY_TO_SUBMIT') ||
    (view.canManageVerification &&
      (view.state === 'NOT_STARTED' ||
        view.state === 'REJECTED' ||
        view.state === 'REVERIFICATION_REQUIRED' ||
        (view.state === 'READY_TO_SUBMIT' && canSubmitCase)));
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
      className={renewalStep ? 'space-y-4 py-2' : 'space-y-4 p-5'}
      style={{ fontFamily: lang === 'ar' ? "'Cairo', 'Inter', sans-serif" : "'Inter', sans-serif" }}
    >
      {renewalStep ? (
        <IdentityRenewalHeader
          step={renewalStep}
          suspended={suspendedRenewal}
          copy={copy}
          submittedAt={view.submittedAt}
        />
      ) : (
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
            <p className="mt-1.5 text-white/75" style={{ fontSize: '13px', lineHeight: 1.55 }}>
              {copy.body}
            </p>
          </div>
        </header>
      )}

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

      {!renewalStep && <VerificationAxisBadges axes={view.axes} />}

      {/* What the reviewer said, when there is something to act on. */}
      {(correctionRequested ||
        view.state === 'REJECTED' ||
        (view.state === 'REVERIFICATION_REQUIRED' && view.reasonCode)) && (
        <section aria-label={t.reasonHeading} className="rounded-xl border p-3">
          <h3 className="text-sm font-semibold">{t.reasonHeading}</h3>
          <p className="mt-1 text-sm" data-testid="verification-reason">
            {reasonText(lang, view.reasonCode)}
          </p>
        </section>
      )}

      <VerificationDocuments
        view={view}
        documents={verificationCase?.documents}
        renewalStep={renewalStep}
        disabled={busy || offline}
        onChoose={canUpload ? chooseDocument : undefined}
        showFileHint={errorText !== t.fileTypes}
      />

      {progress !== null && (
        <div data-testid="verification-progress">
          <Progress value={progress} aria-label={t.submitting} />
          <p className="text-xs text-muted-foreground">{progress}%</p>
        </div>
      )}

      {canUpload && (
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPTED.join(',')}
          // Keyboard and assistive-technology users use the visible buttons,
          // which establish a document target before opening the file picker.
          hidden
          aria-label={t.uploadLabel}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onFileChosen(file);
            e.target.value = '';
          }}
        />
      )}

      {/* Submission and resubmission both use the server's action list.
          Opening a case and uploading still require MANAGE_VERIFICATION. */}
      {primaryLabel && canRunPrimaryAction && (
        <ProviderButton
          shape="onboarding"
          size="block"
          tone={view.state === 'CHANGES_REQUESTED' && canSubmitCase ? 'secondary' : 'primary'}
          disabled={busy || (offline && !navigationHref)}
          aria-busy={busy}
          onClick={primaryAction}
        >
          {busy ? pendingLabel : primaryLabel}
        </ProviderButton>
      )}
      {view.state === 'CHANGES_REQUESTED' && canSubmitCase && (
        <ProviderButton
          shape="onboarding"
          size="block"
          disabled={busy || offline}
          aria-busy={submitMut.isPending}
          onClick={() => submitMut.mutate()}
        >
          {submitMut.isPending ? t.submitting : t.resubmit}
        </ProviderButton>
      )}
      {(view.state === 'SCANNING' ||
        view.state === 'SCAN_RETRY_PENDING' ||
        view.state === 'PENDING_REVIEW' ||
        view.state === 'UNAVAILABLE') && (
        <div className="space-y-2">
          <ProviderButton
            shape="onboarding"
            tone="secondary"
            size="block"
            disabled={refreshing || offline}
            aria-busy={refreshing}
            onClick={() => {
              void capsQuery.refetch();
              if (canReadCase) void caseQuery.refetch();
            }}
          >
            {t.refresh}
          </ProviderButton>
          {(view.state === 'SCANNING' || view.state === 'SCAN_RETRY_PENDING') && (
            <ProviderButton
              shape="onboarding"
              tone="secondary"
              size="block"
              onClick={() => navigate('/provider/support')}
            >
              {t.contactSupport}
            </ProviderButton>
          )}
        </div>
      )}
      {renewalStep && <VerificationAxisBadges axes={view.axes} />}
    </section>
  );
}
