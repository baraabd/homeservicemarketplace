import { useRef, useState } from 'react';
import { ImagePlus, RefreshCw } from 'lucide-react';
import { PortfolioImage } from './PortfolioImage';
import {
  PROVIDER_PORTFOLIO_CONTENT_TYPES,
  type ProviderPortfolioItem,
} from '@homeservicemarketplace/contracts';

import { useLang } from '../../../i18n/LanguageContext';
import {
  useDeletePortfolioItem,
  useProviderPortfolio,
  useReorderPortfolio,
  useUpdatePortfolioItem,
} from '../../../hooks/provider/useProviderPortfolio';
import { usePortfolioUpload } from './usePortfolioUpload';
import { usePortfolioImageRetries } from './usePortfolioImageRetries';
import { PortfolioUploadStatus } from './PortfolioUploadStatus';
import { PORTFOLIO_COPY, portfolioErrorText } from './portfolio-copy';
import { currentPublicationAck } from '../../../../lib/provider/publication-ack';
import { Button } from '../../ds/Button';
import { IconButton } from '../../ds/IconButton';
import { Badge } from '../../ui/badge';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { Textarea } from '../../ui/textarea';
import { Skeleton } from '../../ui/skeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../ui/alert-dialog';

// Sprint 9B.10 — the provider's gallery.
//
// docs/sprint-09b10/PROVIDER_PORTFOLIO.md
//
// REUSED, NOT REBUILT: `ds/Button`, `ui/{badge,input,label,textarea,progress,
// skeleton,alert-dialog}`, `useLang` for locale and direction, and the
// existing `/v1/media/presigned-url` upload pipeline. No new UI framework, no
// second upload system, no new design tokens — every colour and spacing value
// below is an existing Tailwind token already used elsewhere in this app.
//
// DIRECTION IS NEVER HARD-CODED. Reordering is the one place an RTL bug is
// invisible in review and obvious to a user: "move earlier" must move an item
// towards the START of the reading order, which is the right-hand side in
// Arabic. The controls are therefore labelled by INTENT (earlier / later), the
// arrows are flipped from `dir`, and the layout uses logical properties so the
// browser handles the mirroring.

const ACCEPTED = PROVIDER_PORTFOLIO_CONTENT_TYPES.join(',');

export interface PortfolioSectionProps {
  /**
   * Register a portfolio upload with the onboarding exit contract.
   *
   * Sprint 09B.29 Phase 4. A portfolio upload is a standalone atomic mutation
   * — it does not go through the autosave queue — so without this the exit
   * gate saw nothing in flight and let the provider leave mid-upload. The
   * presign had already reserved a key and the PUT may already have landed;
   * what was lost was the attach, which is precisely the window that strands
   * an object in storage (O-4).
   *
   * INJECTED, not read from context. This component is mounted on the provider
   * profile screen as well as inside onboarding, and a context hook here would
   * either throw there or need an optional variant whose only purpose is to
   * paper over a wiring mistake. Absent means "no exit contract to join",
   * which is the correct state outside onboarding rather than a degraded one.
   */
  trackWork?: (work: Promise<unknown>) => void;
}

export function PortfolioSection({ trackWork }: PortfolioSectionProps = {}) {
  const { lang, dir } = useLang();
  const t = PORTFOLIO_COPY[lang];

  const query = useProviderPortfolio();
  const { upload, reset, progress, errorCode } = usePortfolioUpload();
  const uploading = progress !== null;
  const updateMut = useUpdatePortfolioItem();
  const reorderMut = useReorderPortfolio();
  const deleteMut = useDeletePortfolioItem();

  const fileInput = useRef<HTMLInputElement>(null);
  // The exact sentence the provider is agreeing to, and the version that
  // will be recorded against it. One call so the two cannot diverge.
  const ack = currentPublicationAck(lang === 'ar' ? 'ar' : 'en');

  const [consent, setConsent] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', description: '' });
  const [confirmDelete, setConfirmDelete] = useState<ProviderPortfolioItem | null>(null);

  const items = query.data?.items ?? [];
  const images = usePortfolioImageRetries(items);
  const remaining = query.data?.remainingSlots ?? 0;
  const atLimit = remaining <= 0;

  async function runUpload(file: File) {
    await upload(file, ack.version);
    setPendingFile(null);
    setConsent(false);
  }

  /**
   * Register an upload with the exit contract, then end the chain.
   *
   * Outside onboarding `trackWork` is absent and this is simply the place the
   * rejection stops.
   */
  function trackUpload(work: Promise<unknown>): void {
    trackWork?.(work);
    void work.catch(() => {});
  }

  function move(index: number, delta: number) {
    const next = [...items];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    reorderMut.mutate(next.map((i) => i.id));
  }

  // ── loading ─────────────────────────────────────────────────────────────
  if (query.isLoading) {
    return (
      <section aria-busy="true" aria-label={t.sectionTitle} className="space-y-3">
        <h2 className="text-lg font-semibold">{t.sectionTitle}</h2>
        <span className="sr-only">{t.loading}</span>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-square w-full rounded-lg" />
          ))}
        </div>
      </section>
    );
  }

  // ── load failure ────────────────────────────────────────────────────────
  if (query.isError) {
    return (
      <section aria-label={t.sectionTitle} className="space-y-3">
        <h2 className="text-lg font-semibold">{t.sectionTitle}</h2>
        <p role="alert" className="text-sm text-destructive">
          {t.loadFailed}
        </p>
        <Button variant="secondary" tone="provider" onClick={() => void query.refetch()}>
          {t.retry}
        </Button>
      </section>
    );
  }

  return (
    <section aria-label={t.sectionTitle} className="space-y-4">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">{t.sectionTitle}</h2>
        <p className="text-sm text-muted-foreground">{t.sectionSubtitle}</p>
      </header>

      {/* ── empty ────────────────────────────────────────────────────────── */}
      {items.length === 0 && !pendingFile && (
        <div
          data-testid="portfolio-empty"
          className="rounded-lg border border-dashed p-6 text-center"
        >
          <p className="font-medium">{t.emptyTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.emptyBody}</p>
        </div>
      )}
      {items.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">{t.reorderHint}</p>
          <ul
            data-testid="portfolio-grid"
            className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3"
          >
            {items.map((item, index) => (
              <li
                key={item.id}
                data-testid="portfolio-item"
                className="min-w-0 overflow-hidden rounded-2xl border bg-pv-surface"
              >
                <PortfolioImage
                  src={item.media.url}
                  available={item.media.available}
                  alt={item.title ?? t.sectionTitle}
                  itemId={item.id}
                  retryKey={images.attempts.get(item.id)}
                  onReadError={images.reportFailure}
                  onReadSuccess={images.reportSuccess}
                  className="aspect-[4/3] w-full bg-pv-surface-sunken object-cover"
                  loading="lazy"
                />
                <div className="space-y-2 p-2">
                  {!images.missing.has(item.id) && (
                    <Badge
                      className="max-w-full whitespace-normal text-start"
                      variant={item.moderationState === 'REJECTED' ? 'destructive' : 'secondary'}
                    >
                      {item.moderationState === 'APPROVED'
                        ? t.moderationApproved
                        : item.moderationState === 'REJECTED'
                          ? t.moderationRejected
                          : t.moderationPending}
                    </Badge>
                  )}

                  {editing === item.id ? (
                    // Controlled inputs rather than a <form>: the design
                    // system's Button has no `type` prop, so a Cancel inside a
                    // form would submit it. Holding the draft in state keeps
                    // both buttons plain onClick handlers.
                    <div className="space-y-2">
                      <Label htmlFor={`title-${item.id}`}>{t.captionLabel}</Label>
                      <Input
                        id={`title-${item.id}`}
                        value={draft.title}
                        placeholder={t.captionPlaceholder}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      />
                      <Label htmlFor={`desc-${item.id}`}>{t.descriptionLabel}</Label>
                      <Textarea
                        id={`desc-${item.id}`}
                        value={draft.description}
                        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          tone="provider"
                          state={updateMut.isPending ? 'loading' : 'default'}
                          onClick={() =>
                            updateMut.mutate(
                              {
                                itemId: item.id,
                                input: { title: draft.title, description: draft.description },
                              },
                              { onSuccess: () => setEditing(null) },
                            )
                          }
                        >
                          {t.save}
                        </Button>
                        <Button variant="text" tone="provider" onClick={() => setEditing(null)}>
                          {t.cancel}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="truncate text-sm font-medium">{item.title ?? ''}</p>
                      <div className="flex flex-wrap gap-1">
                        {items.length > 1 && (
                          <div className="flex gap-1">
                            <IconButton
                              variant="ghost"
                              size="md"
                              label={t.moveUp}
                              state={index === 0 || reorderMut.isPending ? 'disabled' : 'default'}
                              icon={dir === 'rtl' ? '→' : '←'}
                              onClick={() => move(index, -1)}
                            />
                            <IconButton
                              variant="ghost"
                              size="md"
                              label={t.moveDown}
                              state={
                                index === items.length - 1 || reorderMut.isPending
                                  ? 'disabled'
                                  : 'default'
                              }
                              icon={dir === 'rtl' ? '←' : '→'}
                              onClick={() => move(index, 1)}
                            />
                          </div>
                        )}
                        <Button
                          variant="text"
                          tone="provider"
                          onClick={() => {
                            setDraft({
                              title: item.title ?? '',
                              description: item.description ?? '',
                            });
                            setEditing(item.id);
                          }}
                        >
                          {t.edit}
                        </Button>
                        <Button
                          variant="text"
                          tone="provider"
                          onClick={() => setConfirmDelete(item)}
                        >
                          {t.delete}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {images.failed ? (
            <div className="space-y-2">
              {items.some(
                (item) => item.media.available === false && images.missing.has(item.id),
              ) && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t.imageUnavailableHelp}
                </p>
              )}
              <Button
                variant="secondary"
                tone="provider"
                leadingIcon={<RefreshCw size={16} aria-hidden="true" />}
                onClick={images.retry}
              >
                {t.retryImages}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {/* ── add ──────────────────────────────────────────────────────────── */}
      <div className="space-y-2">
        {atLimit ? (
          <p data-testid="portfolio-limit" className="text-sm text-muted-foreground">
            {t.limitReachedNotice}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {remaining} {t.slotsRemaining}
          </p>
        )}

        <input
          disabled={atLimit || uploading}
          tabIndex={-1}
          ref={fileInput}
          type="file"
          accept={ACCEPTED}
          className="sr-only"
          // Its OWN accessible name, distinct from the visible button that
          // triggers it. Two controls sharing one name is an ambiguity for
          // anyone navigating by name — a screen reader announces "Add photo,
          // button" twice with no way to tell which is which.
          aria-label={t.fileInputLabel}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && !uploading && !atLimit) {
              reset();
              setConsent(false);
              setPendingFile(file);
            }
            // Reset so choosing the SAME file again still fires a change.
            e.target.value = '';
          }}
        />

        {pendingFile && (
          <div
            className="space-y-3 rounded-2xl border bg-pv-surface p-3"
            data-testid="portfolio-consent"
          >
            <PortfolioUploadStatus lang={lang} file={pendingFile} progress={progress} />
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 accent-pv-accent"
                disabled={uploading}
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                aria-label={ack.text}
              />
              <span>
                {ack.text}
                <span className="block text-xs text-muted-foreground">{t.consentHint}</span>
              </span>
            </label>
            {errorCode && (
              <p
                role="alert"
                data-testid="portfolio-error"
                className="rounded-lg bg-pv-danger-bg p-2 text-sm text-pv-danger"
              >
                {portfolioErrorText(lang, errorCode)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                tone="provider"
                state={uploading || !consent ? 'disabled' : 'default'}
                onClick={() => trackUpload(runUpload(pendingFile))}
              >
                {t.addButton}
              </Button>
              <Button
                variant="text"
                tone="provider"
                state={uploading ? 'disabled' : 'default'}
                onClick={() => {
                  reset();
                  setPendingFile(null);
                  setConsent(false);
                }}
              >
                {t.uploadCancel}
              </Button>
            </div>
          </div>
        )}

        {!pendingFile && !atLimit && (
          <Button
            variant="secondary"
            tone="provider"
            fullWidth
            leadingIcon={<ImagePlus size={18} aria-hidden="true" />}
            onClick={() => fileInput.current?.click()}
          >
            {items.length === 0 ? t.addButton : t.addAnother}
          </Button>
        )}
      </div>

      {/* ── delete confirmation ──────────────────────────────────────────── */}
      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
      >
        <AlertDialogContent dir={dir}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.deleteConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.deleteConfirmBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.deleteCancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDelete) deleteMut.mutate(confirmDelete.id);
                setConfirmDelete(null);
              }}
            >
              {t.deleteConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
