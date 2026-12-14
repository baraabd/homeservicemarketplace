import { useCallback, useState } from 'react';
import { ImageOff } from 'lucide-react';

import { PortfolioImage } from '../../../components/provider/portfolio/PortfolioImage';
import { ownerPortfolioImageUrl } from '../../../components/provider/portfolio/portfolio-image-url';
import { PORTFOLIO_COPY } from '../../../components/provider/portfolio/portfolio-copy';
import { useProviderPortfolio } from '../../../hooks/provider/useProviderPortfolio';
import { ProviderButton, ProviderNotice } from '../../provider-ui';
import { PUBLIC_PROFILE_COPY } from '../copy/public-profile-copy';
import { REVIEW_COPY, type Lang } from '../copy/review-copy';
import { SERVICES_COPY } from '../copy/services-copy';

/** Owner-only gallery. Pending photos stay outside the customer preview. */
export function ReviewGallery({ lang }: { lang: Lang }) {
  const gallery = useProviderPortfolio();
  const copy = PORTFOLIO_COPY[lang];
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reportFailure = useCallback(() => setFailed(true), []);

  if (gallery.isPending) return <p role="status">{copy.loading}</p>;
  const items = gallery.data?.items;
  if (gallery.isError || !Array.isArray(items)) {
    return (
      <ProviderNotice
        tone="blocked"
        title={copy.loadFailed}
        actionLabel={copy.retry}
        onAction={() => void gallery.refetch()}
      />
    );
  }
  if (!items.length) return <p className="text-pv-muted">{copy.emptyTitle}</p>;

  const labels = {
    APPROVED: SERVICES_COPY[lang].stateHeading.APPROVED,
    PENDING: copy.moderationPending,
    REJECTED: copy.moderationRejected,
  };
  return (
    <>
      <p className="text-pv-muted">{REVIEW_COPY[lang].galleryHint}</p>
      <ul className="mt-3 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3 p-0">
        {items.map((item, index) => {
          const url = ownerPortfolioImageUrl(item);
          return (
            <li key={item.id} className="min-w-0">
              <figure>
                <div className="aspect-video overflow-hidden rounded-xl border border-pv-border bg-pv-surface-sunken">
                  {url ? (
                    <PortfolioImage
                      src={url}
                      available={item.media.available}
                      alt={
                        item.title ||
                        PUBLIC_PROFILE_COPY[lang].photoPosition(index + 1, items.length)
                      }
                      locale={lang}
                      retryKey={attempt}
                      onReadError={reportFailure}
                      compact
                      className="size-full object-contain"
                    />
                  ) : (
                    <span className="grid size-full place-items-center text-pv-muted">
                      <ImageOff size={20} aria-hidden="true" />
                    </span>
                  )}
                </div>
                <figcaption className="mt-1 grid gap-0.5">
                  {item.title && <bdi>{item.title}</bdi>}
                  <span className="text-pv-help font-semibold text-pv-muted">
                    {labels[item.moderationState]}
                  </span>
                </figcaption>
              </figure>
            </li>
          );
        })}
      </ul>
      {failed && (
        <ProviderButton
          tone="secondary"
          className="mt-2"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          {copy.retryImages}
        </ProviderButton>
      )}
    </>
  );
}
