import { formatReviewDate } from '../format-review-date';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { matchQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { ArrowLeft, ArrowRight, Mail, RefreshCw } from 'lucide-react';
import type {
  AdminProviderReviewMutationResponse,
  AdminProviderReviewTaskId,
  ProviderProfileCorrectionField,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../../i18n/LanguageContext';
import { adminProvidersQueryKeys } from '../../../hooks/admin/useAdminProviders';
import { getProviderReview, requestStatus, reviewQueryKey } from '../api';
import { REVIEW_COPY, statusLabel } from '../copy';
import { applicationStatusValue } from '../application-presentation';
import { identityScanRefreshInterval } from '../identity-review-guidance';
import { ReviewBadge, ReviewBanner, StatusBadge } from './ReviewPrimitives';
import { ReviewDossier } from './ReviewDossier';
import { ReviewTaskTabs } from './ReviewTaskTabs';
import { useReviewTaskNavigation } from '../useReviewTaskNavigation';
import { ReviewIdentity } from './ReviewIdentity';
import { ReviewCategories } from './ReviewCategories';
import { ReviewPortfolio } from './ReviewPortfolio';
import { ReviewDecisionPanel } from './ReviewDecisionPanel';
import { ReviewAccountActions } from './ReviewAccountActions';
import { ReviewProfileCorrections } from './ReviewProfileCorrections';
import { ReviewEvidenceCorrection } from './ReviewEvidenceCorrection';
import { ReviewDeferredSteps } from './ReviewDeferredSteps';
import '../admin-review.css';

const ProviderActivity = lazy(() => import('./ProviderActivity'));

const AdminWorkAreaChanges = lazy(() =>
  import('../../provider-work-area/AdminWorkAreaChanges').then((module) => ({
    default: module.AdminWorkAreaChanges,
  })),
);

const CORRECTION_SECTIONS: Array<{
  task: AdminProviderReviewTaskId;
  fields: ProviderProfileCorrectionField[];
}> = [
  { task: 'BASICS_IDENTITY', fields: ['displayName'] },
  { task: 'SERVICES_EXPERIENCE', fields: ['yearsOfExperience', 'professionSince'] },
  { task: 'PORTFOLIO', fields: ['headline', 'bio'] },
];

/** Route-owned application review; server actions and capabilities are authoritative. */
export function AdminProviderReviewWorkspace({
  providerProfileId,
  onBack,
}: {
  providerProfileId: string;
  onBack?: () => void;
}) {
  return (
    <ReviewWorkspace
      key={providerProfileId}
      providerProfileId={providerProfileId}
      onBack={onBack}
    />
  );
}

function ReviewWorkspace({
  providerProfileId,
  onBack,
}: {
  providerProfileId: string;
  onBack?: () => void;
}) {
  const { lang, dir } = useLang();
  const t = REVIEW_COPY[lang];
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const activity = params.get('tab') === 'activity';

  function showActivity(show: boolean) {
    const next = new URLSearchParams(location.search);
    if (show) next.set('tab', 'activity');
    else next.delete('tab');
    void navigate(
      { search: next.toString(), hash: '' },
      {
        state: location.state,
        preventScrollReset: true,
      },
    );
  }
  const qc = useQueryClient();
  const taskNavigation = useReviewTaskNavigation();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [source, setSource] = useState<'submitted' | 'current'>('submitted');
  const query = useQuery({
    queryKey: reviewQueryKey(providerProfileId),
    queryFn: ({ signal }) => getProviderReview(providerProfileId, signal),
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      activity || query.state.status === 'error'
        ? false
        : identityScanRefreshInterval(query.state.data?.verification),
    retry: false,
  });
  const review = query.data;
  const readOnly = query.isError || query.isFetching;
  const loadedProviderId = review?.provider.id;
  useEffect(() => {
    if (loadedProviderId) headingRef.current?.focus({ preventScroll: true });
  }, [loadedProviderId]);
  const denied = query.isError && [401, 403, 404].includes(requestStatus(query.error) ?? 0);
  async function refresh() {
    const response = await query.refetch();
    // Keep a failed refresh in the error surface, never pretend stale facts are current.
    if (response.isError) throw response.error;
    // The dossier is nested under the detail key. Refresh its siblings without
    // requesting the same dossier twice or interrupting a new inspection.
    void qc.invalidateQueries({
      queryKey: adminProvidersQueryKeys.detail(providerProfileId),
      predicate: (entry) =>
        !matchQuery({ queryKey: reviewQueryKey(providerProfileId), exact: true }, entry),
    });
    return response.data;
  }
  function decided(response: AdminProviderReviewMutationResponse) {
    qc.setQueryData(reviewQueryKey(providerProfileId), response.review);
    void qc.invalidateQueries({ queryKey: adminProvidersQueryKeys.root });
    void qc.invalidateQueries({ queryKey: ['admin', 'verification'] });
  }
  const BackIcon = dir === 'rtl' ? ArrowRight : ArrowLeft;
  const selectedSource = !review?.submission ? 'current' : source;
  const snapshot =
    selectedSource === 'current'
      ? (review?.current ?? null)
      : (review?.submission?.snapshot ?? null);
  return (
    <div
      className="admin-review ar-stack ar-workspace"
      dir={dir}
      lang={lang}
      data-testid="admin-provider-review-workspace"
      data-admin-review-layout="tabbed-v1"
    >
      <div className="ar-subheader">
        <button
          type="button"
          className="ar-button"
          onClick={() => (onBack ? onBack() : navigate('/admin/providers'))}
        >
          <BackIcon size={17} aria-hidden />
          {t.back}
        </button>
        <button
          type="button"
          className="ar-button"
          data-testid="review-refresh"
          disabled={query.isFetching}
          onClick={() => void refresh().catch(() => undefined)}
        >
          <RefreshCw size={16} aria-hidden />
          {t.refresh}
        </button>
      </div>
      {query.isLoading && (
        <div className="ar-stack" role="status" aria-busy="true">
          <p>{t.loading}</p>
          <div className="ar-skeleton" />
          <div className="ar-skeleton" />
        </div>
      )}
      {query.isError && (
        <ReviewBanner role="alert" tone="danger">
          {requestStatus(query.error) === 403
            ? t.forbidden
            : requestStatus(query.error) === 404
              ? t.notFound
              : t.failed}
          <div>
            <button
              className="ar-button"
              type="button"
              onClick={() => void refresh().catch(() => undefined)}
            >
              {t.retry}
            </button>
          </div>
        </ReviewBanner>
      )}
      {review && !denied && (
        <>
          <header className="ar-header">
            <div className="ar-person">
              <div className="ar-avatar" aria-hidden>
                {review.provider.displayName
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((name) => name[0])
                  .join('')}
              </div>
              <div>
                <span className="ar-eyebrow">{t.eyebrow}</span>
                <h1 className="ar-title" ref={headingRef} tabIndex={-1}>
                  <bdi dir="auto">{review.provider.displayName}</bdi>
                </h1>
                <div className="ar-meta">
                  {review.provider.email && (
                    <span>
                      <Mail size={15} aria-hidden />
                      <bdi>{review.provider.email}</bdi>
                    </span>
                  )}
                  {review.submission && (
                    <span>
                      {t.submittedAt}:{' '}
                      {formatReviewDate(review.submission.submittedAt, lang, t.notProvided)}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {review.submission && !activity && (
              <div className="ar-tabs" role="group" aria-label={t.application}>
                {(['submitted', 'current'] as const).map((value) => (
                  <button
                    type="button"
                    className="ar-button"
                    key={value}
                    data-testid={`review-source-${value}`}
                    aria-pressed={selectedSource === value}
                    onClick={() => setSource(value)}
                  >
                    {value === 'submitted' ? t.submitted : t.current}
                  </button>
                ))}
              </div>
            )}
          </header>
          <div className="ar-status-grid">
            <div className="ar-status-cell">
              <span className="ar-muted">{t.account}</span>
              <StatusBadge value={review.provider.accountStatus} lang={lang} />
              {review.provider.standingState && (
                <StatusBadge value={review.provider.standingState} lang={lang} />
              )}
            </div>
            <div className="ar-status-cell" data-testid="review-application-status">
              <span className="ar-muted">{t.application}</span>
              <StatusBadge
                value={applicationStatusValue(
                  review.provider.onboardingState,
                  review.provider.providerStatus,
                )}
                lang={lang}
              />
            </div>
            <div className="ar-status-cell">
              <span className="ar-muted">{t.identity}</span>
              <StatusBadge value={review.provider.verificationState ?? 'UNVERIFIED'} lang={lang} />
              {review.verification && (
                <small className="ar-muted">
                  {t.identityCaseState}: {statusLabel(review.verification.state, lang)}
                </small>
              )}
            </div>
            <div className="ar-status-cell">
              <span className="ar-muted">{t.access}</span>
              <ReviewBadge tone={review.canWork ? 'success' : 'neutral'}>
                {review.canWork ? t.allowed : t.blocked}
              </ReviewBadge>
            </div>
          </div>
          <div
            className="ar-tabs"
            role="group"
            aria-label={lang === 'ar' ? 'ملف المهني' : 'Professional details'}
          >
            <button
              type="button"
              className="ar-button"
              aria-pressed={!activity}
              onClick={() => showActivity(false)}
            >
              {lang === 'ar' ? 'ملف الانضمام' : 'Application dossier'}
            </button>
            <button
              type="button"
              className="ar-button"
              aria-pressed={activity}
              onClick={() => showActivity(true)}
            >
              {lang === 'ar' ? 'نشاط المهني' : 'Professional activity'}
            </button>
          </div>
          {activity ? (
            <Suspense fallback={<p role="status">{t.loading}</p>}>
              {!query.isError && <ProviderActivity review={review} lang={lang} />}
            </Suspense>
          ) : (
            <>
              <a className="ar-button ar-mobile-decision" href="#review-decision-panel">
                {t.reviewPanel}
              </a>
              <div className="ar-layout">
                <div className="ar-stack">
                  {review.submission && snapshot ? (
                    <p className="ar-muted">
                      {selectedSource === 'current' ? t.currentHint : t.sourceHint}
                    </p>
                  ) : (
                    <ReviewBanner tone={review.submission ? 'warning' : 'neutral'}>
                      {review.submission
                        ? t.historicalMissing
                        : applicationStatusValue(
                              review.provider.onboardingState,
                              review.provider.providerStatus,
                            ) === 'ACCEPTED'
                          ? t.acceptedWithoutSnapshot
                          : t.noSubmission}
                    </ReviewBanner>
                  )}
                  <ReviewDeferredSteps snapshot={snapshot} lang={lang} />
                  <ReviewTaskTabs
                    lang={lang}
                    blockers={review.blockers}
                    value={taskNavigation.task}
                    onValueChange={taskNavigation.selectTask}
                    focusLinkedPanel={taskNavigation.focusLinkedPanel}
                  >
                    <ReviewDossier
                      submittedSource={selectedSource === 'submitted'}
                      review={review}
                      snapshot={snapshot}
                      lang={lang}
                      corrections={
                        applicationStatusValue(
                          review.provider.onboardingState,
                          review.provider.providerStatus,
                        ) === 'ACCEPTED'
                          ? Object.fromEntries(
                              CORRECTION_SECTIONS.map(({ task, fields }) => [
                                task,
                                <ReviewProfileCorrections
                                  key={task}
                                  providerProfileId={providerProfileId}
                                  fields={fields}
                                  lang={lang}
                                  readOnly={readOnly}
                                  active={taskNavigation.task === task}
                                  onChanged={refresh}
                                />,
                              ]),
                            )
                          : {
                              SERVICES_EXPERIENCE: (
                                <ReviewEvidenceCorrection
                                  review={review}
                                  lang={lang}
                                  readOnly={readOnly}
                                  onChanged={refresh}
                                  kind="experience"
                                />
                              ),
                            }
                      }
                      identity={
                        <ReviewIdentity
                          review={review}
                          lang={lang}
                          onChanged={refresh}
                          readOnly={readOnly}
                        />
                      }
                      categories={
                        <ReviewCategories
                          review={review}
                          lang={lang}
                          onChanged={refresh}
                          readOnly={readOnly}
                        />
                      }
                      portfolio={
                        <ReviewPortfolio
                          review={review}
                          lang={lang}
                          onChanged={refresh}
                          readOnly={readOnly}
                        />
                      }
                      workArea={
                        <Suspense fallback={<p role="status">{t.loading}</p>}>
                          <AdminWorkAreaChanges
                            key={providerProfileId}
                            providerProfileId={providerProfileId}
                            readOnly={readOnly}
                            active={taskNavigation.task === 'WORK_AREA'}
                          />
                        </Suspense>
                      }
                    />
                  </ReviewTaskTabs>
                  <ReviewAccountActions
                    providerProfileId={providerProfileId}
                    lang={lang}
                    onChanged={refresh}
                    readOnly={readOnly}
                  />
                </div>
                <ReviewDecisionPanel
                  review={review}
                  lang={lang}
                  onChanged={refresh}
                  onDecided={decided}
                  readOnly={readOnly}
                />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
