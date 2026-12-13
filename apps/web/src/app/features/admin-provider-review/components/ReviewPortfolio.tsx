import { formatReviewDate } from '../format-review-date';
import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  AdminPortfolioItem,
  AdminPortfolioListResponse,
  AdminProviderReview,
  ReviewAdminPortfolioItemRequest,
} from '@homeservicemarketplace/contracts';
import { Image, LockKeyhole, ZoomIn } from 'lucide-react';
import { api } from '../../../../lib/api';
import { reviewQueryKey, requestStatus } from '../api';
import { REVIEW_COPY, type ReviewLanguage } from '../copy';
import { ReviewBanner, StatusBadge } from './ReviewPrimitives';
import { ReviewDialog } from './ReviewDialog';
import { ReviewMutationNotice } from './ReviewMutationNotice';
import { ReviewEvidenceCorrection } from './ReviewEvidenceCorrection';
import { usePrivatePortfolioImage } from '../evidence/usePrivatePortfolioImage';
import { EVIDENCE_REVIEW_COPY } from '../evidence/evidence-review-copy';

const portfolioPath = (id: string) => `/v1/admin/providers/${encodeURIComponent(id)}/portfolio`;

export function ReviewPortfolio({
  review,
  lang,
  onChanged,
  readOnly = false,
}: {
  review: AdminProviderReview;
  lang: ReviewLanguage;
  onChanged: () => Promise<unknown>;
  readOnly?: boolean;
}) {
  const t = REVIEW_COPY[lang];
  const evidenceCopy = EVIDENCE_REVIEW_COPY[lang];
  const providerId = review.provider.id;
  const query = useQuery({
    queryKey: [...reviewQueryKey(providerId), 'portfolio'],
    queryFn: async ({ signal }) =>
      (await api.get<AdminPortfolioListResponse>(portfolioPath(providerId), { signal })).data,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [openId, setOpenId] = useState(0);
  const [selected, setSelected] = useState<AdminPortfolioItem | null>(null);
  const [action, setAction] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<number | null>(null);
  const [invalid, setInvalid] = useState(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const recoveryRef = useRef<HTMLButtonElement | null>(null);
  const denied = query.isError && [401, 403, 404].includes(requestStatus(query.error) ?? 0);
  const paused = readOnly || query.isFetching || query.isError;
  const current = query.data?.items.find((item) => item.id === selected?.id);
  const selectionCurrent = !!selected && !!current && current.revision === selected.revision;
  const canModerate = !paused && selectionCurrent && review.permissions.canModeratePortfolio;
  // A list denial also invalidates an already-open private viewer. Hiding only
  // the cards leaves the portal, metadata and resident image bytes visible.
  const image = usePrivatePortfolioImage(providerId, denied ? null : selected, openId);
  // A MIME-labelled Blob is not proof that a browser could display its bytes.
  // Approval requires the exact inspected image to finish loading; a broken
  // preview must never leave the approve control enabled.
  const [renderedImage, setRenderedImage] = useState<{ url: string; failed: boolean } | null>(null);
  const imageDisplayed = !!image?.url && renderedImage?.url === image.url && !renderedImage.failed;
  const imageRenderFailed =
    !!image?.url && renderedImage?.url === image.url && renderedImage.failed;
  function canInspectAction(choice: 'APPROVE' | 'REJECT') {
    if (image?.failedStatus === 401 || image?.failedStatus === 403) return false;
    return choice === 'APPROVE'
      ? imageDisplayed
      : !!image?.url ||
          image?.failedStatus === 404 ||
          current?.reviewBlockedReason === 'MEDIA_UNAVAILABLE';
  }
  // Reset this component's selection on the authoritative denial transition
  // before committing children, rather than cascading a second effect render.
  // Keep transient failures separate: their unsent reason must survive.
  const [previousDenied, setPreviousDenied] = useState(denied);
  if (denied !== previousDenied) {
    setPreviousDenied(denied);
    if (denied) {
      setSelected(null);
      setAction(null);
      setReason('');
      setError(null);
    }
  }
  async function refreshPortfolio() {
    const result = await query.refetch();
    // TanStack refetch resolves an error result by default; Promise.all alone
    // does not establish success and must not discard the reviewer's reason.
    if (result.isError) throw result.error;
    return result.data;
  }
  const mutation = useMutation({
    mutationFn: async (body: ReviewAdminPortfolioItemRequest) => {
      if (!selected) throw new Error('No image selected');
      return api.patch<AdminPortfolioItem>(
        `${portfolioPath(providerId)}/${encodeURIComponent(selected.id)}/review`,
        body,
      );
    },
  });
  async function confirm() {
    if (
      !selected ||
      !action ||
      !canModerate ||
      !canInspectAction(action) ||
      mutation.isPending ||
      !current?.availableActions?.includes(action) ||
      error === 403 ||
      error === 409
    )
      return;
    if (action === 'REJECT' && !reason.trim()) {
      setInvalid(true);
      return;
    }
    try {
      await mutation.mutateAsync({
        action,
        expectedRevision: selected.revision,
        ...(action === 'REJECT' ? { reason: reason.trim() } : {}),
      });
      setSelected(null);
      setAction(null);
      setReason('');
      setError(null);
      await Promise.all([refreshPortfolio(), onChanged()]);
    } catch (failure) {
      setError(requestStatus(failure) ?? 500);
    }
  }
  return (
    <div className="ar-stack" data-testid="review-portfolio">
      <div className="ar-divider" />
      <div>
        <h3 className="ar-subheading">{t.galleryCurrent}</h3>
        <p className="ar-muted">{t.galleryHint}</p>
        <p className="ar-muted">{evidenceCopy.privateHint}</p>
      </div>
      {query.isLoading && <p role="status">{t.loading}</p>}
      {query.isError && (
        <ReviewBanner tone="warning" role="alert">
          {requestStatus(query.error) === 403
            ? lang === 'ar'
              ? 'ليست لديك صلاحية للاطلاع على صور المعرض.'
              : 'You do not have permission to inspect portfolio images.'
            : t.mediaFailed}
          <button
            ref={recoveryRef}
            data-testid="review-portfolio-retry"
            className="ar-button"
            type="button"
            onClick={() => void query.refetch()}
          >
            {t.retry}
          </button>
        </ReviewBanner>
      )}
      {query.data &&
        !query.isError &&
        (query.data.items.length ? (
          <div className="ar-gallery">
            {query.data.items.map((item, index) => (
              <article
                key={item.id}
                className="ar-gallery-item"
                data-testid={`review-portfolio-${item.id}`}
              >
                <div className="ar-gallery-image">
                  <div className="ar-image-placeholder">
                    <Image size={30} aria-hidden />
                    <span>{evidenceCopy.privateImage}</span>
                  </div>
                </div>
                <div className="ar-gallery-body">
                  <strong>{item.title || `${t.order} ${index + 1}`}</strong>
                  <StatusBadge value={item.moderationState} lang={lang} />
                  {item.description && (
                    <p className="ar-muted ar-portfolio-description">{item.description}</p>
                  )}
                  {item.moderationReason && <p>{item.moderationReason}</p>}
                  <button
                    type="button"
                    className="ar-button"
                    data-testid={`review-portfolio-open-${item.id}`}
                    disabled={paused}
                    onClick={(event) => {
                      if (paused) return;
                      openerRef.current = event.currentTarget;
                      setOpenId((value) => value + 1);
                      setRenderedImage(null);
                      setSelected(item);
                      setAction(null);
                      setReason('');
                      setError(null);
                      setInvalid(false);
                    }}
                  >
                    <ZoomIn size={16} aria-hidden />
                    {t.openImage}
                  </button>
                  <ReviewEvidenceCorrection
                    key={`${providerId}:${review.submission?.id}:${item.id}`}
                    review={review}
                    lang={lang}
                    onChanged={onChanged}
                    readOnly={paused}
                    kind="portfolio"
                    itemId={item.id}
                  />
                </div>
              </article>
            ))}
          </div>
        ) : (
          <ReviewBanner>{t.galleryEmpty}</ReviewBanner>
        ))}
      <ReviewDialog
        open={!!selected && !denied}
        onClose={() => {
          if (!mutation.isPending) setSelected(null);
        }}
        title={selected?.title || t.openImage}
        description={t.galleryHint}
        openerRef={denied ? recoveryRef : openerRef}
      >
        <ReviewMutationNotice
          lang={lang}
          paused={paused}
          stale={
            !!selected &&
            (!selectionCurrent ||
              (!!action &&
                (!review.permissions.canModeratePortfolio ||
                  !current?.availableActions?.includes(action))))
          }
        />
        {image?.url && !imageRenderFailed ? (
          <img
            key={image.url}
            src={image.url}
            alt={selected?.description || selected?.title || t.openImage}
            className="ar-inspected-image"
            onLoad={() => setRenderedImage({ url: image.url!, failed: false })}
            onError={() => setRenderedImage({ url: image.url!, failed: true })}
          />
        ) : image?.failed || imageRenderFailed ? (
          <ReviewBanner role="alert" tone="danger">
            <p>{t.mediaFailed}</p>
            {(image?.failedStatus === 429 || (image?.failedStatus ?? 0) >= 500) && (
              <p>{evidenceCopy.imageTemporary}</p>
            )}
            <button
              className="ar-button"
              type="button"
              data-testid="review-portfolio-media-retry"
              disabled={paused || mutation.isPending}
              onClick={() => {
                setRenderedImage(null);
                setOpenId((value) => value + 1);
              }}
            >
              {t.retry}
            </button>
          </ReviewBanner>
        ) : (
          <div className="ar-gallery-image" role="status">
            <LockKeyhole size={26} aria-hidden />
            {evidenceCopy.imageLoading}
          </div>
        )}
        {selected && (
          <>
            <p>{selected.description}</p>
            <StatusBadge value={selected.moderationState} lang={lang} />
            <small className="ar-muted">
              {t.revision} {selected.revision} ·{' '}
              {formatReviewDate(selected.updatedAt, lang, t.notProvided)}
            </small>
            {!!image?.url && !imageDisplayed && !imageRenderFailed && (
              <p className="ar-muted" role="status">
                {evidenceCopy.imageCheck}
              </p>
            )}
            {selected.reviewBlockedReason && (
              <ReviewBanner tone="warning">
                {selected.reviewBlockedReason === 'PUBLICATION_ACK_REQUIRED'
                  ? lang === 'ar'
                    ? 'يجب أن يؤكد المهني حق نشر هذه الصورة قبل قبولها.'
                    : 'The provider must confirm publication rights before this image can be approved.'
                  : selected.reviewBlockedReason === 'MEDIA_UNAVAILABLE'
                    ? lang === 'ar'
                      ? 'ملف الصورة غير متاح للفحص. اطلب من المهني رفع صورة بديلة قبل الموافقة عليها.'
                      : 'The image file is unavailable for inspection. Ask the provider for a replacement before approval.'
                    : lang === 'ar'
                      ? 'تحتاج هذه الصورة القديمة إلى نقل تخزينها قبل اتخاذ قرار. احتفظنا بحالتها الحالية.'
                      : 'This older image needs its storage migrated before a decision can be recorded. Its current state is preserved.'}
              </ReviewBanner>
            )}
            {review.permissions.canModeratePortfolio && (
              <div className="ar-actions">
                {(selected.availableActions ?? []).map((choice) => (
                  <button
                    type="button"
                    key={choice}
                    data-testid={`review-portfolio-action-${choice.toLowerCase()}`}
                    className={`ar-button${action === choice ? ' ar-button-primary' : ''}`}
                    disabled={
                      !canModerate ||
                      !current?.availableActions?.includes(choice) ||
                      !canInspectAction(choice) ||
                      mutation.isPending ||
                      !!error
                    }
                    aria-pressed={action === choice}
                    onClick={() => {
                      if (!canModerate || !current?.availableActions?.includes(choice)) return;
                      setAction(choice);
                      setInvalid(false);
                    }}
                  >
                    {choice === 'APPROVE' ? t.approveImage : t.rejectImage}
                  </button>
                ))}
              </div>
            )}
            {action === 'REJECT' && (
              <label className="ar-label">
                {t.imageReason}
                <textarea
                  className="ar-input"
                  value={reason}
                  rows={3}
                  maxLength={1000}
                  required
                  aria-invalid={invalid}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setInvalid(false);
                  }}
                />
                <small>{t.messageHint}</small>
              </label>
            )}
            {invalid && (
              <ReviewBanner role="alert" tone="danger">
                {t.imageReasonRequired}
              </ReviewBanner>
            )}
            {error && (
              <ReviewBanner role="alert" tone="danger">
                {error === 409 ? t.conflict : error === 403 ? t.noActions : t.mutationFailed}
              </ReviewBanner>
            )}
            {(error === 409 ||
              paused ||
              (!!selected && !selectionCurrent) ||
              (!!action && !current?.availableActions?.includes(action))) && (
              <button
                className="ar-button"
                type="button"
                data-testid="review-portfolio-reload"
                disabled={query.isFetching || mutation.isPending}
                onClick={async () => {
                  try {
                    await Promise.all([refreshPortfolio(), onChanged()]);
                    setSelected(null);
                  } catch {
                    /* Keep the inspected revision and reason on failure. */
                  }
                }}
              >
                {t.refresh}
              </button>
            )}
            {error !== 409 && action && (
              <button
                className="ar-button ar-button-primary"
                type="button"
                data-testid="review-portfolio-confirm"
                disabled={
                  !canModerate ||
                  !current?.availableActions?.includes(action) ||
                  mutation.isPending ||
                  !canInspectAction(action) ||
                  error === 403
                }
                onClick={() => void confirm()}
              >
                {mutation.isPending ? t.saving : t.confirm}
              </button>
            )}
            {!!selected.history?.length && (
              <details>
                <summary className="ar-disclosure">{t.history}</summary>
                <ul className="ar-list">
                  {selected.history.map((entry) => (
                    <li key={entry.id}>
                      <StatusBadge value={entry.action} lang={lang} />
                      <p>{entry.reason}</p>
                      <small className="ar-muted">
                        {formatReviewDate(entry.at, lang, t.notProvided)}
                      </small>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </ReviewDialog>
    </div>
  );
}
