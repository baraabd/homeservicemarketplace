import { useState, type ReactNode } from 'react';
import { Eye, MapPin, UserRound } from 'lucide-react';
import { publicMediaCrossOrigin, resolveMediaUrl } from '../../../lib/media-url';
import {
  PUBLIC_PROFILE_COPY,
  type Lang,
} from '../../features/provider-onboarding-v2/copy/public-profile-copy';
import { ProviderCard } from '../../features/provider-ui/primitives';

interface ProviderProfilePreviewProps {
  lang: Lang;
  displayName: string | null;
  avatarUrl: string | null;
  headline: string | null | undefined;
  city: string | null;
  /** A null value omits the live editor's placeholder in a saved preview. */
  bio: string | null;
  radiusKm?: number | null;
  years?: number | null;
  editAction?: ReactNode;
}

export function ProviderAvatar({
  avatarUrl,
  displayName,
}: Pick<ProviderProfilePreviewProps, 'avatarUrl' | 'displayName'>) {
  const name = displayName?.trim();
  const initials = name
    ?.split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('');
  const photo = resolveMediaUrl(avatarUrl);
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  if (!photo || photo === failedPhoto) {
    return initials ? <span className="uppercase">{initials}</span> : <UserRound size={28} />;
  }
  return (
    <img
      src={photo}
      crossOrigin={publicMediaCrossOrigin(photo)}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailedPhoto(photo)}
      className="size-full object-cover"
    />
  );
}

// Keep this a local preview. Only display fields enter the card, and typing
// never triggers another fetch or a second autosave.
export function ProviderProfilePreview({
  lang,
  displayName,
  avatarUrl,
  headline,
  city,
  bio,
  radiusKm,
  years,
  editAction,
}: ProviderProfilePreviewProps) {
  const copy = PUBLIC_PROFILE_COPY[lang];
  const name = displayName?.trim();
  const locality = city?.split(/[,،]/, 1)[0]?.trim();
  const summary =
    locality && radiusKm != null && years != null
      ? copy.previewLine(locality, radiusKm, years)
      : null;

  return (
    <section
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      aria-label={copy.previewTitle}
      data-testid="customer-preview"
      className="min-w-0 text-start [overflow-wrap:anywhere]"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-pv-label font-semibold text-pv-muted">
          <Eye size={16} aria-hidden="true" />
          {copy.previewTitle}
        </h2>
        {editAction}
      </div>
      <ProviderCard className="overflow-hidden shadow-sm">
        <div className="relative flex items-center gap-4 overflow-hidden bg-linear-to-br from-pv-hero-from to-pv-hero-to p-4 text-pv-hero-fg">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -end-12 -top-20 size-48 rounded-full border-[24px] border-pv-hero-fg/10"
          />
          <div
            aria-hidden="true"
            className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-pv-card border-2 border-pv-hero-fg bg-pv-hero-fg text-pv-display font-bold text-pv-hero-to shadow-sm"
          >
            <ProviderAvatar avatarUrl={avatarUrl} displayName={displayName} />
          </div>
          <div className="relative min-w-0">
            <p className="text-pv-display font-bold leading-pv-heading">
              <bdi>{name || copy.previewMissingName}</bdi>
            </p>
            <p
              className="mt-1 text-pv-body font-medium leading-pv-panel"
              data-testid="preview-title"
            >
              <bdi>{headline?.trim() || copy.previewMissingTitle}</bdi>
            </p>
          </div>
        </div>
        {(locality || bio != null) && (
          <div className="space-y-3 p-4">
            {locality && (
              <p className="flex items-start gap-1.5 text-pretty text-pv-label font-medium leading-pv-panel text-pv-muted">
                <MapPin className="mt-0.5 shrink-0 text-pv-accent" size={16} aria-hidden="true" />
                {summary ? (
                  <span data-testid="preview-line">{summary}</span>
                ) : (
                  <bdi>{locality}</bdi>
                )}
              </p>
            )}
            {bio?.trim() ? (
              <p
                className="whitespace-pre-wrap text-pv-body leading-pv-lead text-pv-text"
                dir="auto"
              >
                {bio.trim()}
              </p>
            ) : bio != null ? (
              <p className="text-pv-body leading-pv-panel text-pv-muted">
                {copy.previewEmptyAbout}
              </p>
            ) : null}
          </div>
        )}
      </ProviderCard>
    </section>
  );
}
