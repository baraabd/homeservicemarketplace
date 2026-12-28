import { Camera, ImagePlus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { usePhotoCapture } from '../../../runtime/media';
import { useLang } from '../../i18n/LanguageContext';
import { RequestMediaGallery } from '../ds/RequestMediaGallery';

function usePreview(photo?: Blob) {
  const [preview, setPreview] = useState<{ photo: Blob; url: string }>();
  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    // A blob URL has an external lifetime owned by this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreview({ photo, url });
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  return preview?.photo === photo ? preview?.url : undefined;
}

export function PhotoPicker({
  photo,
  change,
  disabled,
}: {
  photo?: File;
  change: (file?: File) => void;
  disabled: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [invalid, setInvalid] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const preview = usePreview(photo);
  function select(file: File) {
    const valid =
      ['image/jpeg', 'image/png'].includes(file.type) &&
      file.size > 0 &&
      file.size <= 5 * 1024 * 1024;
    setInvalid(!valid);
    if (valid && !disabled) change(file);
  }
  const capture = usePhotoCapture(lang, select);
  const purposeId = useId();
  const action =
    'grid min-h-11 min-w-11 place-items-center rounded-full focus-visible:ring-2 disabled:opacity-50';
  return (
    <div className="flex flex-wrap items-center gap-1">
      {photo ? (
        <div className="flex items-center gap-2 rounded-xl bg-slate-100 p-1 text-slate-900">
          {preview && (
            <img
              className="size-12 rounded-lg object-cover"
              alt={ar ? 'معاينة الصورة' : 'Preview'}
              src={preview}
            />
          )}
          <button
            type="button"
            className={action}
            aria-label={ar ? 'إزالة الصورة' : 'Remove photo'}
            disabled={disabled}
            onClick={() => change()}
          >
            <X size={18} />
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            className={action}
            disabled={disabled}
            aria-label={ar ? 'إرفاق صورة' : 'Attach photo'}
            onClick={() => gallery.current?.click()}
          >
            <ImagePlus size={20} />
          </button>
          <button
            type="button"
            className={action}
            disabled={disabled}
            aria-label={ar ? 'التقاط صورة' : 'Take photo'}
            aria-describedby={purposeId}
            onClick={() => camera.current?.click()}
          >
            <Camera size={20} />
          </button>
          <span
            id={purposeId}
            className="min-w-0 flex-1 text-xs leading-5 text-slate-600 dark:text-slate-300"
          >
            {ar
              ? 'التقط صورة للمحادثة وراجعها قبل الإرسال.'
              : 'Take a chat photo and review it before sending.'}
          </span>
          {[true, false].map((take) => (
            <input
              hidden
              key={take ? 'camera' : 'gallery'}
              ref={take ? camera : gallery}
              type="file"
              accept="image/jpeg,image/png"
              capture={take ? 'environment' : undefined}
              onClick={take ? capture.onClick : undefined}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) select(file);
              }}
            />
          ))}
        </>
      )}
      {invalid && (
        <span role="alert" className="text-xs">
          {ar ? 'اختر صورة PNG أو JPEG حتى ٥ ميغابايت.' : 'Choose PNG or JPEG up to 5 MB.'}
        </span>
      )}
      {!photo && capture.notice && (
        <span role="alert" className="text-xs">
          {capture.notice}
        </span>
      )}
    </div>
  );
}

// Fetch only on demand. A protected response must never become a public URL.
export function ChatPhoto({
  side,
  room,
  id,
}: {
  side: 'me' | 'provider';
  room: string;
  id: string;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [photo, setPhoto] = useState<Blob>();
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  const preview = usePreview(photo);
  const label = ar ? 'عرض الصورة' : 'View photo';
  if (preview) return <RequestMediaGallery urls={[preview]} previewLang={lang} ariaLabel={label} />;
  const load = async () => {
    controller.current = new AbortController();
    setState('loading');
    try {
      const { data } = await api.get<Blob>(
        '/v1/' +
          side +
          '/conversations/' +
          encodeURIComponent(room) +
          '/messages/' +
          encodeURIComponent(id) +
          '/photo',
        { responseType: 'blob', signal: controller.current.signal, timeout: 15000 },
      );
      if (data.type !== 'image/jpeg') throw new Error('Invalid photo');
      setPhoto(data);
    } catch {
      setState('failed');
    }
  };
  return (
    <button
      type="button"
      onClick={() => void load()}
      disabled={state === 'loading'}
      className="flex min-h-11 items-center gap-2 text-sm font-bold underline"
    >
      <ImagePlus size={18} />
      {state === 'failed'
        ? ar
          ? 'إعادة تحميل الصورة'
          : 'Retry photo'
        : state === 'loading'
          ? ar
            ? 'جارٍ التحميل…'
            : 'Loading…'
          : label}
    </button>
  );
}
