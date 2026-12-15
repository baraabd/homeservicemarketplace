import { useState } from 'react';
import { Expand, ImageOff } from 'lucide-react';

import { publicMediaCrossOrigin, resolveMediaUrl } from '../../../lib/media-url';
import type { Lang } from '../../i18n/translations';
import { RequestPhotoViewer } from './RequestPhotoViewer';

const VIDEO_EXTENSION = /\.(mp4|mov|webm|m4v)(?:[?#]|$)/i;

const DEFAULT_THUMB_CLASS =
  'w-16 h-16 object-cover rounded-md border border-slate-200 dark:border-slate-600 flex-shrink-0';

export interface RequestMediaGalleryProps {
  urls: string[] | null | undefined;
  /** Override the strip container classes. */
  className?: string;
  /** Override each thumbnail's classes (size/shape). */
  thumbClassName?: string;
  testId?: string;
  ariaLabel?: string;
  /** Enable localized, full-screen photo previews on interactive surfaces. */
  previewLang?: Lang;
  previewTitle?: string;
  /** Captions indexed by the exact input URL, before resolving the API origin. */
  captions?: ReadonlyMap<string, string>;
}

export function RequestMediaGallery({
  urls,
  className,
  thumbClassName,
  testId,
  ariaLabel,
  previewLang,
  previewTitle,
  captions,
}: RequestMediaGalleryProps) {
  const [preview, setPreview] = useState<{ index: number; opener: HTMLButtonElement } | null>(null);
  const resolved = [...new Set((urls ?? []).map((u) => resolveMediaUrl(u)).filter(Boolean))];

  if (resolved.length === 0) return null;
  const resolvedCaptions =
    captions && new Map([...captions].map(([url, text]) => [resolveMediaUrl(url), text]));
  const photos = resolved.filter((url) => !VIDEO_EXTENSION.test(url));

  return (
    <div
      className={className ?? 'flex gap-2 overflow-x-auto -mx-1 px-1 pb-1'}
      style={{ scrollbarWidth: 'none' }}
      data-testid={testId}
      aria-label={ariaLabel}
    >
      {resolved.map((url) => {
        const index = photos.indexOf(url);
        const thumb = <MediaThumb key={url} url={url} thumbClassName={thumbClassName} />;
        if (!previewLang || index < 0) return thumb;
        return (
          <button
            key={url}
            type="button"
            className="group relative shrink-0 cursor-zoom-in rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600"
            aria-haspopup="dialog"
            title={resolvedCaptions?.get(url)}
            aria-label={
              previewLang === 'ar'
                ? `تكبير الصورة ${index + 1} من ${photos.length}`
                : `Open photo ${index + 1} of ${photos.length}`
            }
            onClick={(event) => setPreview({ index, opener: event.currentTarget })}
          >
            {thumb}
            <Expand
              aria-hidden
              className="absolute bottom-1 end-1 size-5 rounded bg-slate-950/75 p-1 text-white group-hover:bg-blue-600 group-focus-visible:bg-blue-600"
            />
          </button>
        );
      })}
      {previewLang && preview && photos.length > 0 && (
        <RequestPhotoViewer
          lang={previewLang}
          photos={photos}
          title={previewTitle ?? ariaLabel}
          captions={resolvedCaptions}
          initialIndex={preview.index}
          opener={preview.opener}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}

function MediaThumb({ url, thumbClassName }: { url: string; thumbClassName?: string }) {
  const [errored, setErrored] = useState(false);
  const base = thumbClassName ?? DEFAULT_THUMB_CLASS;

  if (errored) {
    return (
      <span
        className={`${base} flex items-center justify-center bg-slate-100 dark:bg-slate-700`}
        data-testid="media-thumb-fallback"
        aria-hidden="true"
      >
        <ImageOff size={18} className="text-slate-400" />
      </span>
    );
  }

  if (VIDEO_EXTENSION.test(url)) {
    return (
      <video
        src={url}
        className={base}
        muted
        playsInline
        preload="metadata"
        data-testid="media-thumb-video"
        onError={() => setErrored(true)}
      />
    );
  }

  return (
    <img
      crossOrigin={publicMediaCrossOrigin(url)}
      referrerPolicy="no-referrer"
      src={url}
      alt=""
      loading="lazy"
      className={base}
      data-testid="media-thumb-img"
      onError={() => setErrored(true)}
    />
  );
}
