import { Fragment, useId, useState } from 'react';
import { ChevronDown, LockKeyhole, Pencil } from 'lucide-react';
import type { ProviderOnboardingDraftView } from '@homeservicemarketplace/contracts';

import {
  ProviderAvatar,
  ProviderProfilePreview,
} from '../../../components/provider/ProviderProfilePreview';
import { PORTFOLIO_COPY } from '../../../components/provider/portfolio/portfolio-copy';
import { findWorkAreaCity, useWorkAreaCities } from '../../../hooks/provider/useWorkAreaCities';
import { CASE_STATE_LABELS } from '../../admin-verification/copy/verification-copy';
import { ProviderCard, ProviderStatusBadge } from '../../provider-ui';
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_STATUS_LABELS,
  STATE_COPY,
  UI_COPY,
} from '../../provider-verification/copy/provider-verification-copy';
import {
  currentIdentityDocument,
  identityRequirement,
  type useVerificationCase,
} from '../../provider-verification/useVerificationCase';
import {
  awaitingAutomaticScan,
  providerDocumentState,
} from '../../provider-verification/verification-document';
import { toWeek } from '../availability/weekly-schedule';
import { AVAILABILITY_COPY } from '../copy/availability-copy';
import { IDENTITY_COPY } from '../copy/basics-copy';
import { TASK_TITLES } from '../copy/onboarding-hub-copy';
import { PUBLIC_PROFILE_COPY } from '../copy/public-profile-copy';
import { REVIEW_COPY, type Lang } from '../copy/review-copy';
import { SERVICES_COPY } from '../copy/services-copy';
import { reviewRows } from '../hub-task-summary';
import { AvailabilityWeekSummary } from './AvailabilityWeekSummary';
import { ReviewGallery } from './ReviewGallery';

interface PreviewProps {
  identity: ReturnType<typeof useVerificationCase>;
  draft: ProviderOnboardingDraftView;
  lang: Lang;
  editable: boolean;
  onEdit: (taskId: string) => void;
}

/** Never include evidence URLs or private document identifiers in the review. */
function IdentityStatus({ lang, identity }: Pick<PreviewProps, 'lang' | 'identity'>) {
  const { verificationCase, loading, failed, canReadCase, retry, view } = identity;
  const copy = REVIEW_COPY[lang];
  const document = currentIdentityDocument(verificationCase);
  const target = identityRequirement(verificationCase);

  function status() {
    if (loading) return UI_COPY[lang].loading;
    if (failed || !canReadCase) return STATE_COPY[lang].UNAVAILABLE.title;
    if (verificationCase && !target) return IDENTITY_COPY[lang].notRequired;
    if (verificationCase && verificationCase.state !== 'DRAFT') {
      return CASE_STATE_LABELS[lang][verificationCase.state];
    }
    if (!document) return copy.identityMissing;
    if (view.state === 'SUBMISSION_QUEUED') return STATE_COPY[lang].SUBMISSION_QUEUED.title;
    if (view.state === 'READY_TO_SUBMIT') return copy.identityReady;
    const label = DOCUMENT_STATUS_LABELS[lang][providerDocumentState(document)];
    return awaitingAutomaticScan(document) ? `${label} · ${copy.identityAfterScan}` : label;
  }

  return (
    <p
      className="mt-1 text-pv-label text-pv-muted"
      role="status"
      data-testid="review-identity-status"
    >
      {target ? DOCUMENT_KIND_LABELS[lang][target.kind] : IDENTITY_COPY[lang].title} · {status()}
      {failed && (
        <button type="button" className="ms-2 min-h-11 text-pv-accent underline" onClick={retry}>
          {copy.retry}
        </button>
      )}
    </p>
  );
}

function ReviewDetails({ draft, lang, editable, onEdit, identity }: PreviewProps) {
  const data = draft.data;
  const copy = REVIEW_COPY[lang];
  const profile = PUBLIC_PROFILE_COPY[lang];
  const cities = useWorkAreaCities(data.serviceAreaCityId ? data.serviceAreaCountryCode : null);
  const match = findWorkAreaCity(
    cities.data?.cities ?? [],
    data.serviceAreaCityId,
    data.serviceAreaCity,
  );
  const city = (lang === 'ar' && match?.nameAr) || match?.nameEn || data.serviceAreaCity;
  const rows = reviewRows(draft, TASK_TITLES[lang], lang, city);
  const specialtyCopy = SERVICES_COPY[lang];

  function edit(taskId: string, title: string, id = taskId) {
    return (
      <button
        type="button"
        onClick={() => onEdit(taskId)}
        disabled={!editable}
        aria-label={`${copy.editRow}: ${title}`}
        data-testid={`review-edit-${id}`}
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2 text-pv-label font-bold text-pv-accent hover:bg-pv-accent-subtle disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
      >
        <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
        {copy.editRow}
      </button>
    );
  }

  return (
    <div
      className="grid min-w-0 gap-4 text-start text-pv-label leading-pv-panel text-pv-text [overflow-wrap:anywhere]"
      data-testid="review-summary"
    >
      <ProviderProfilePreview
        lang={lang}
        displayName={data.displayName}
        avatarUrl={data.profileImageUrl}
        headline={data.headline}
        city={city}
        radiusKm={data.matchingRadiusKm ?? data.serviceAreaRadiusKm}
        years={data.yearsOfExperience}
        bio={data.bio || null}
        editAction={edit('PORTFOLIO', profile.bioLegend)}
      />
      <ProviderCard className="min-w-0 px-4 pb-4 pt-2" data-testid="review-gallery">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-pv-body font-bold">{PORTFOLIO_COPY[lang].sectionTitle}</h2>
          {edit('PORTFOLIO#portfolio', PORTFOLIO_COPY[lang].sectionTitle, 'gallery')}
        </div>
        <ReviewGallery lang={lang} />
      </ProviderCard>
      <section>
        <h2 className="mb-1.5 text-pv-body font-bold">{copy.applicationDetails}</h2>
        <p className="mb-3 flex items-start gap-1.5 text-pv-help text-pv-muted">
          <LockKeyhole className="mt-0.5 shrink-0" size={15} aria-hidden="true" />
          {copy.identityPrivate}
        </p>
        <ProviderCard className="divide-y divide-pv-border px-4">
          {rows.map((row) => (
            <div key={row.taskId} className="py-3" data-testid={`review-row-${row.taskId}`}>
              <div className="flex min-h-11 items-center justify-between gap-2">
                <h3 className="text-pv-body font-semibold">{row.title}</h3>
                {row.waiting ? (
                  <ProviderStatusBadge tone="waiting" shape="pill" label={copy.rowInReview} />
                ) : (
                  edit(row.taskId, row.title)
                )}
              </div>
              <p className="text-pv-body text-pv-text">
                {row.parts.map((part, index) => (
                  <Fragment key={index}>
                    {index > 0 && ' • '}
                    <bdi
                      dir={
                        row.taskId === 'BASICS_IDENTITY' && part === data.phoneNumber
                          ? 'ltr'
                          : 'auto'
                      }
                    >
                      {part}
                    </bdi>
                  </Fragment>
                ))}
              </p>
              {row.taskId === 'BASICS_IDENTITY' && (
                <IdentityStatus lang={lang} identity={identity} />
              )}
              {row.taskId === 'SERVICES_EXPERIENCE' && (
                <>
                  {data.additionalInformation && (
                    <p dir="auto" className="mt-1 whitespace-pre-wrap text-pv-muted">
                      {data.additionalInformation}
                    </p>
                  )}
                  <ul className="mt-2 grid list-none gap-1 p-0">
                    {data.specialties?.map((service) => (
                      <li
                        key={service.categoryId}
                        className="flex flex-wrap justify-between gap-1 text-pv-help text-pv-muted"
                      >
                        <span>
                          <bdi>{lang === 'ar' ? service.labelAr : service.labelEn}</bdi>
                          {service.categoryId === data.primarySpecialtyId &&
                            ` · ${specialtyCopy.primaryBadge}`}
                        </span>
                        <span>{specialtyCopy.stateHeading[service.state]}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {row.taskId === 'WORKING_HOURS' && (
                <details>
                  <summary className="min-h-11 cursor-pointer py-3 font-semibold text-pv-accent">
                    {AVAILABILITY_COPY[lang].summaryLegend}
                  </summary>
                  <AvailabilityWeekSummary
                    week={toWeek(data.availability)}
                    lang={lang}
                    timezoneDisplay={data.resolvedTimezone?.display ?? null}
                    status={{ kind: 'idle' }}
                    hasApplied={false}
                    hasUnappliedChanges={false}
                  />
                </details>
              )}
            </div>
          ))}
        </ProviderCard>
      </section>
    </div>
  );
}

/** Keep the same preview accessible on direct links to the consent step.
 * Mount protected media only when the applicant opens the full preview. */
export function ReviewApplication({ compact, ...props }: PreviewProps & { compact?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  if (!compact) return <ReviewDetails {...props} />;

  const { displayName, profileImageUrl } = props.draft.data;
  return (
    <div className="min-w-0">
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-xl border border-pv-border bg-pv-surface p-3 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent"
        aria-expanded={expanded}
        aria-controls={panelId}
        data-testid="review-toggle-preview"
        onClick={() => setExpanded(!expanded)}
      >
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-pv-accent-subtle font-bold text-pv-accent"
        >
          <ProviderAvatar avatarUrl={profileImageUrl} displayName={displayName} />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5 [overflow-wrap:anywhere]">
          <bdi className="text-pv-body font-bold text-pv-text">{displayName}</bdi>
          <span className="text-pv-label text-pv-accent">
            {REVIEW_COPY[props.lang].applicationPreview}
          </span>
        </span>
        <ChevronDown size={18} aria-hidden="true" className={expanded ? 'rotate-180' : ''} />
      </button>
      {!expanded &&
        (currentIdentityDocument(props.identity.verificationCase) || props.identity.failed) && (
          <IdentityStatus lang={props.lang} identity={props.identity} />
        )}
      <div id={panelId} hidden={!expanded} className="mt-3">
        {expanded && <ReviewDetails {...props} />}
      </div>
    </div>
  );
}
