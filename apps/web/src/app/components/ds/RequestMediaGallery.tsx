import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Loader2, Play, RotateCw, X } from 'lucide-react';

import { resolveMediaUrl } from '../../../lib/media-url';
import { useLang } from '../../i18n/LanguageContext';

// Only for the API's published request media. Admin and verification evidence
// have separate authenticated readers and must never be shown in this gallery.
const VIDEO_EXTENSION = /\.(mp4|mov|webm|m4v)(?:[?#]|$)/i;
const DEFAULT_THUMB_CLASS =
  'w-16 h-16 object-cover rounded-md border border-slate-200 dark:border-slate-600 flex-shrink-0';

export interface RequestMediaGalleryProps {
  urls: string[] | null | undefined;
  className?: string;
  thumbClassName?: string;
  testId?: string;
  ariaLabel?: string;
}

export function RequestMediaGallery({
  urls,
  className,
  thumbClassName,
  testId,
  ariaLabel,
}: RequestMediaGalleryProps) {
  const { lang, dir } = useLang();
  const ar = lang === 'ar';
  const resolved = (urls ?? []).map((u) => resolveMediaUrl(u)).filter(Boolean);
  if (!resolved.length) return null;
  return (
    <div
      className={className ?? 'flex gap-2 overflow-x-auto -mx-1 px-1 pb-1'}
      style={{ scrollbarWidth: 'none' }}
      data-testid={testId}
      role="group"
      aria-label={ariaLabel ?? (ar ? 'مرفقات الطلب' : 'Request attachments')}
    >
      {resolved.map((url, index) => {
        const video = VIDEO_EXTENSION.test(url);
        const kind = video ? (ar ? 'فيديو' : 'Video') : ar ? 'صورة' : 'Photo';
        const label = ar
          ? `${kind} ${index + 1} من ${resolved.length}`
          : `${kind} ${index + 1} of ${resolved.length}`;
        return (
          <Dialog.Root key={`${index}:${url}`}>
            <MediaPreview
              url={url}
              label={label}
              video={video}
              thumb={thumbClassName ?? DEFAULT_THUMB_CLASS}
            />
            <Dialog.Portal>
              <Dialog.Overlay className="fixed inset-0 z-[1200] bg-slate-950/80" />
              <Dialog.Content
                dir={dir}
                aria-describedby={undefined}
                className="fixed top-1/2 left-1/2 z-[1201] w-[94vw] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl bg-slate-950 text-white shadow-xl"
              >
                <div className="flex items-center justify-between gap-2 ps-4 pe-1 py-1">
                  <Dialog.Title className="text-sm font-semibold">{label}</Dialog.Title>
                  <Dialog.Close
                    className="grid size-11 place-items-center rounded-full hover:bg-slate-700"
                    aria-label={ar ? 'إغلاق' : 'Close'}
                  >
                    <X size={20} aria-hidden />
                  </Dialog.Close>
                </div>
                <MediaPreview url={url} label={label} video={video} />
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        );
      })}
    </div>
  );
}

function MediaPreview({
  url,
  label,
  video,
  thumb,
}: {
  url: string;
  label: string;
  video: boolean;
  thumb?: string;
}) {
  const { lang } = useLang();
  const [status, setStatus] = useState<'pending' | 'ready' | 'failed'>('pending');
  const ar = lang === 'ar';
  const frame = thumb ?? 'w-full h-[min(74dvh,48rem)]';
  if (status === 'failed') {
    // Remount the original URL on explicit retry. Never append cache-busters
    // or change signed paths, and don't spin on a permanent failure.
    return (
      <button
        type="button"
        data-testid={thumb ? 'media-thumb-fallback' : 'media-preview-fallback'}
        className={`${frame} flex flex-col gap-1 items-center justify-center bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-white text-xs font-medium`}
        aria-label={ar ? `تعذّر تحميل ${label}. إعادة المحاولة` : `Could not load ${label}. Retry`}
        onClick={() => setStatus('pending')}
      >
        <RotateCw aria-hidden size={16} />
        {ar ? 'إعادة' : 'Retry'}
      </button>
    );
  }
  const ready = () => setStatus('ready');
  const failed = () => setStatus('failed');
  const content = (
    <>
      {video ? (
        <video
          src={url}
          aria-label={label}
          className={thumb ? 'size-full object-cover' : 'size-full object-contain'}
          muted={!!thumb}
          controls={!thumb}
          playsInline
          preload="metadata"
          data-testid={thumb ? 'media-thumb-video' : 'media-preview-video'}
          onLoadedMetadata={ready}
          onError={failed}
        />
      ) : (
        <img
          src={url}
          alt={label}
          className={thumb ? 'size-full object-cover' : 'size-full object-contain'}
          loading={thumb ? 'lazy' : 'eager'}
          referrerPolicy="no-referrer"
          data-testid={thumb ? 'media-thumb-img' : 'media-preview-img'}
          onLoad={ready}
          onError={failed}
        />
      )}
      {status === 'pending' ? (
        <span
          className="absolute inset-0 pointer-events-none grid place-items-center bg-slate-900/35 text-white"
          aria-hidden
        >
          <Loader2 className="motion-safe:animate-spin" size={18} />
        </span>
      ) : thumb && video ? (
        <span
          className="absolute inset-0 grid place-items-center bg-slate-900/40 text-white"
          aria-hidden
        >
          <Play size={18} />
        </span>
      ) : null}
    </>
  );
  return thumb ? (
    <Dialog.Trigger
      type="button"
      className={`${frame} relative overflow-hidden`}
      aria-label={ar ? `عرض ${label}` : `Open ${label}`}
      aria-busy={status === 'pending'}
    >
      {content}
    </Dialog.Trigger>
  ) : (
    <div className={`${frame} relative`} aria-busy={status === 'pending'}>
      {content}
    </div>
  );
}
