import { useLayoutEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ChevronLeft,
  ChevronRight,
  ImageOff,
  LoaderCircle,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import { publicMediaCrossOrigin } from '../../../lib/media-url';
import { useSwipe } from '../../hooks/useSwipe';
import type { Lang } from '../../i18n/translations';

interface RequestPhotoViewerProps {
  lang: Lang;
  photos: string[];
  title?: string;
  captions?: ReadonlyMap<string, string>;
  initialIndex: number;
  opener: HTMLButtonElement;
  onClose: () => void;
}

const control =
  'grid size-11 shrink-0 place-items-center rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-40';
const MAX_ZOOM = 4;

export function RequestPhotoViewer({
  lang,
  photos,
  title,
  captions,
  initialIndex,
  opener,
  onClose,
}: RequestPhotoViewerProps) {
  const ar = lang === 'ar';
  const forwardKey = ar ? 'ArrowLeft' : 'ArrowRight';
  const [selected, setSelected] = useState(initialIndex);
  const index = Math.min(selected, photos.length - 1);
  const src = photos[index];
  const multiple = photos.length > 1;
  const [zoom, setZoom] = useState(1);
  const [aspect, setAspect] = useState<number | 'loading' | 'failed'>('loading');
  const viewport = useRef<HTMLDivElement>(null);

  function move(step: number) {
    if (!multiple) return;
    setSelected((index + step + photos.length) % photos.length);
    setZoom(1);
    setAspect('loading');
  }

  // At fit, a swipe reveals the adjacent picture. Once magnified the scroll
  // area owns the gesture so inspecting edges never skips to another picture.
  const { onTouchStart, onTouchEnd } = useSwipe({
    onSwipeLeft: () => move(ar ? -1 : 1),
    onSwipeRight: () => move(ar ? 1 : -1),
  });

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || zoom === 1) return;
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
    box.scrollTop = (box.scrollHeight - box.clientHeight) / 2;
  }, [zoom]);

  const position = ar
    ? `الصورة ${index + 1} من ${photos.length}`
    : `Photo ${index + 1} of ${photos.length}`;
  const ready = typeof aspect === 'number';

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[1100] bg-slate-950" />
        <Dialog.Content
          dir={ar ? 'rtl' : 'ltr'}
          className="fixed inset-0 z-[1100] flex flex-col bg-slate-950 text-white"
          onCloseAutoFocus={(event) => {
            if (opener.isConnected) {
              event.preventDefault();
              opener.focus({ preventScroll: true });
            }
          }}
          onKeyDown={(event) => {
            if (event.target === viewport.current && zoom > 1) return;
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            move(event.key === forwardKey ? 1 : -1);
          }}
        >
          <header className="flex items-center gap-3 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
            <Dialog.Title className="font-bold">
              {title ?? (ar ? 'صور الطلب' : 'Request photos')}
            </Dialog.Title>
            <span className="text-sm text-slate-300 tabular-nums" aria-live="polite">
              {position}
            </span>
            <Dialog.Close
              className={`${control} ms-auto bg-white/10`}
              aria-label={ar ? 'إغلاق' : 'Close'}
            >
              <X size={22} aria-hidden />
            </Dialog.Close>
          </header>
          <Dialog.Description className="sr-only">
            {ar ? 'كبّر الصورة واسحبها لفحص التفاصيل.' : 'Zoom in and drag to inspect details.'}
          </Dialog.Description>
          <div
            ref={viewport}
            role="region"
            aria-label={position}
            tabIndex={zoom > 1 ? 0 : -1}
            dir="ltr"
            className={`relative flex min-h-0 flex-1 select-none overscroll-contain [container-type:size] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-300 ${zoom > 1 ? 'cursor-grab overflow-auto active:cursor-grabbing' : 'overflow-hidden'}`}
            onTouchStart={zoom === 1 ? onTouchStart : undefined}
            onTouchEnd={zoom === 1 ? onTouchEnd : undefined}
            onPointerDown={(event) => {
              if (zoom > 1 && event.pointerType === 'mouse') {
                event.currentTarget.setPointerCapture(event.pointerId);
              }
            }}
            onPointerMove={(event) => {
              if (zoom > 1 && event.pointerType === 'mouse' && event.buttons === 1) {
                event.currentTarget.scrollBy(-event.movementX, -event.movementY);
              }
            }}
          >
            {aspect === 'loading' && (
              <span className="absolute inset-0 grid place-items-center" role="status">
                <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
                <span className="sr-only">{ar ? 'جارٍ التحميل' : 'Loading photo'}</span>
              </span>
            )}
            {aspect === 'failed' ? (
              <p className="m-auto grid justify-items-center gap-2 text-slate-300" role="alert">
                <ImageOff size={28} aria-hidden />
                {ar ? 'تعذّر تحميل الصورة' : 'Could not load photo'}
              </p>
            ) : (
              <img
                key={src}
                crossOrigin={publicMediaCrossOrigin(src)}
                referrerPolicy="no-referrer"
                src={src}
                alt={position}
                draggable={false}
                className="m-auto h-auto max-w-none shrink-0"
                // The smaller fit dimension preserves the full frame in portrait
                // and landscape. Real dimensions keep all four edges scrollable.
                style={{ width: ready ? `min(${zoom * 100}cqw, ${zoom * 100 * aspect}cqh)` : '0' }}
                onLoad={({ currentTarget }) =>
                  setAspect(currentTarget.naturalWidth / currentTarget.naturalHeight || 1)
                }
                onError={() => setAspect('failed')}
                onDoubleClick={() => setZoom(zoom === 1 ? 2 : 1)}
              />
            )}
          </div>
          {captions?.get(src) && (
            <p
              dir="auto"
              className="mx-auto max-h-[20dvh] w-full max-w-xl overflow-auto px-4 pt-2 text-center text-sm text-white wrap-anywhere"
            >
              {captions.get(src)}
            </p>
          )}
          <footer className="flex items-center justify-center gap-3 px-2 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:gap-8">
            {multiple && (
              <button
                type="button"
                aria-label={ar ? 'الصورة السابقة' : 'Previous photo'}
                className={`${control} bg-white/10`}
                onClick={() => move(-1)}
              >
                <ChevronLeft className="rtl:rotate-180" aria-hidden />
              </button>
            )}
            <div className="flex items-center rounded-full bg-white/10">
              <button
                type="button"
                className={control}
                aria-label={ar ? 'تصغير' : 'Zoom out'}
                disabled={!ready || zoom === 1}
                onClick={() => setZoom(zoom - 1)}
              >
                <ZoomOut size={20} aria-hidden />
              </button>
              <button
                type="button"
                dir="ltr"
                className={`${control} min-w-14 text-sm font-bold tabular-nums`}
                aria-label={ar ? 'عرض الصورة كاملة' : 'Fit photo'}
                onClick={() => setZoom(1)}
              >
                <span aria-live="polite">{zoom * 100}%</span>
              </button>
              <button
                type="button"
                className={control}
                aria-label={ar ? 'تكبير' : 'Zoom in'}
                disabled={!ready || zoom === MAX_ZOOM}
                onClick={() => setZoom(zoom + 1)}
              >
                <ZoomIn size={20} aria-hidden />
              </button>
            </div>
            {multiple && (
              <button
                type="button"
                aria-label={ar ? 'الصورة التالية' : 'Next photo'}
                className={`${control} bg-white/10`}
                onClick={() => move(1)}
              >
                <ChevronRight className="rtl:rotate-180" aria-hidden />
              </button>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
