import { usePhotoCapture } from '@/runtime/media';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ArrowRight, Camera, Images, Info, Video, X } from 'lucide-react';
import { isSupportedRequestMedia } from '../../../lib/media-api';
import { MAX_REQUEST_MEDIA_ITEMS } from '../../../lib/request-media/constants';
import { MAX_REQUEST_UPLOAD_BYTES } from '../../../lib/request-media/upload-policy';
import { useIntakeLang } from '../../features/request-intake/useIntakeLang';

export interface RequestAttachment {
  id: number;
  file: File;
}

// Retain files in the wizard, but only allocate URLs while previews are visible.
function Preview({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = image.current ?? video.current;
    if (!element) return;
    const preview = URL.createObjectURL(file);
    element.src = preview;
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  const style = 'size-full object-cover';
  return file.type.startsWith('video/') ? (
    <>
      <video
        ref={video}
        className={style}
        muted
        playsInline
        preload="metadata"
        aria-label={file.name}
      />
      <Video aria-hidden size={24} className="absolute bottom-2 start-2 text-white drop-shadow" />
    </>
  ) : (
    <img ref={image} alt={file.name} className={style} />
  );
}

export function JobMediaStep({
  guest = false,
  attachments,
  onChange,
  onNext,
  stageClass,
}: {
  guest?: boolean;
  attachments: RequestAttachment[];
  onChange: (items: RequestAttachment[]) => void;
  onNext: () => void;
  stageClass: string;
}) {
  const { t, lang } = useIntakeLang();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [rejected, setRejected] = useState(false);
  const remaining = MAX_REQUEST_MEDIA_ITEMS - attachments.length;
  const maxSize = MAX_REQUEST_UPLOAD_BYTES / (1024 * 1024);
  function addFiles(files: File[]) {
    if (!files.length) return;
    const valid = files.filter(isSupportedRequestMedia).slice(0, remaining);
    setRejected(valid.length < files.length);
    const lastId = attachments[attachments.length - 1]?.id ?? 0;
    onChange([...attachments, ...valid.map((file, i) => ({ file, id: lastId + i + 1 }))]);
  }
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    addFiles(files);
  };
  const capture = usePhotoCapture(lang, (file) => addFiles([file]));
  return (
    <>
      <section className={`${stageClass} px-5 pb-5 pt-4`} aria-labelledby="job-media-heading">
        <div className="flex items-center justify-between gap-2">
          <h2 id="job-media-heading" className="text-xl font-bold text-slate-950">
            {t('wizardMediaTitle')}
          </h2>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
            {t('wizardOptional')}
          </span>
        </div>
        <p id="request-photo-use" className="mt-2 text-sm leading-relaxed text-slate-600">
          {lang === 'ar'
            ? 'استخدم الكاميرا أو اختر صورة محفوظة لتوضيح العمل للمهنيين. يمكنك المتابعة من دون صور.'
            : 'Use the camera or choose a saved photo to show professionals the work. You can continue without photos.'}
        </p>
        {capture.notice && <p role="alert">{capture.notice}</p>}
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          onClick={capture.onClick}
          onChange={pick}
          hidden
          data-testid="job-wizard-camera-input"
        />
        <input
          ref={gallery}
          type="file"
          accept="image/*,video/*"
          multiple
          onChange={pick}
          style={{ display: 'none' }}
          data-testid="job-wizard-media-input"
        />
        <div className="my-5 grid grid-cols-2 gap-3">
          {[
            { ref: camera, Icon: Camera, label: t('wizardCamera') },
            { ref: gallery, Icon: Images, label: t('wizardGallery') },
          ].map(({ ref, Icon, label }) => (
            <button
              type="button"
              key={label}
              aria-describedby="request-photo-use"
              disabled={!remaining}
              onClick={() => ref.current?.click()}
              className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-2xl border border-amber-300 bg-amber-50/60 p-3 text-sm font-bold text-amber-950 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-700 disabled:opacity-50 motion-safe:transition motion-safe:active:scale-95"
            >
              <span className="grid size-12 place-items-center rounded-2xl bg-white text-amber-800 shadow-sm">
                <Icon aria-hidden size={24} />
              </span>
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 text-sm">
          <p role="status" className="font-semibold text-slate-800">
            {t('wizardAttachments')}{' '}
            <bdi dir="ltr">
              {attachments.length} / {MAX_REQUEST_MEDIA_ITEMS}
            </bdi>
          </p>
          <span className="text-xs text-slate-600">
            {lang === 'ar' ? `حتى ${maxSize} م.ب لكل ملف` : `Up to ${maxSize} MB each`}
          </span>
        </div>
        {rejected && (
          <p role="alert" className="mt-2 text-sm text-red-800">
            {t('wizardMediaRejected')}
          </p>
        )}
        {!remaining && <p className="mt-2 text-sm text-slate-600">{t('wizardMediaLimit')}</p>}
        {attachments.length > 0 && (
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {attachments.map(({ id, file }) => (
              <li
                key={id}
                className="relative aspect-square min-w-0 overflow-hidden rounded-xl bg-slate-100 motion-safe:animate-in motion-safe:zoom-in-95"
              >
                <Preview file={file} />
                <button
                  type="button"
                  onClick={() => {
                    onChange(attachments.filter((item) => item.id !== id));
                    setRejected(false);
                  }}
                  aria-label={`${t('wizardRemove')} ${file.name}`}
                  className="absolute end-0 top-0 grid size-11 place-items-center rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-700"
                >
                  <span className="rounded-full bg-slate-950/80 p-1.5 text-white">
                    <X aria-hidden size={16} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-5 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-600">
          <Info aria-hidden className="mt-1 shrink-0" size={16} />
          {guest ? t('wizardGuestMediaNotice') : t('wizardMediaNotice')}
        </p>
      </section>
      <div className="shrink-0 border-t border-slate-100 px-5 py-3">
        <button
          type="button"
          data-testid="job-wizard-next-location"
          onClick={onNext}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-amber-700 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 motion-safe:transition motion-safe:active:scale-[.98]"
        >
          {t(attachments.length ? 'wizardLocationNext' : 'wizardLocationSkip')}
          <ArrowRight size={18} className="rtl:rotate-180" aria-hidden />
        </button>
      </div>
    </>
  );
}
