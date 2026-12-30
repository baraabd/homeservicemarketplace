import { nativeRuntime } from '@/runtime/environment';
import { usePhotoCapture } from '@/runtime/media';
import { useId, useRef, type ChangeEvent } from 'react';
import { Camera, Images } from 'lucide-react';
import { ProviderButton } from '../../provider-ui';
import { EVIDENCE_PHOTOS } from '../../provider-verification/useEvidenceUpload';
import { AVATAR_COPY, type Lang } from '../copy/basics-copy';

interface PhotoSourcePickerProps {
  purpose: 'avatar' | 'identity';
  lang: Lang;
  label: string;
  disabled: boolean;
  replacing: boolean;
  onPick: (file: File) => void;
}

// Only the native file chooser is shared. Each caller owns its upload destination,
// validation and lifecycle. In particular, identity files never enter the avatar pipeline.
export function PhotoSourcePicker({
  purpose,
  lang,
  label,
  disabled,
  replacing,
  onPick,
}: PhotoSourcePickerProps) {
  const purposeId = useId();
  const purposeText =
    purpose === 'identity'
      ? lang === 'ar'
        ? 'صوّر وثيقة هويتك للمراجعة الخاصة أو اختر صورة محفوظة.'
        : 'Photograph your ID for private review or choose a saved image.'
      : lang === 'ar'
        ? 'التقط صورة لملفك العام أو اختر صورة محفوظة.'
        : 'Take a photo for your public profile or choose a saved image.';
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const capture = usePhotoCapture(lang, onPick, purpose === 'avatar');
  const copy = AVATAR_COPY[lang];
  const accept = purpose === 'identity' ? EVIDENCE_PHOTOS.join(',') : 'image/*';

  function select(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!disabled && file) onPick(file);
  }

  return (
    <div role="group" aria-label={label} className="grid min-w-0 grid-cols-2 gap-2">
      <p
        className={nativeRuntime ? 'col-span-2 text-pv-help text-pv-muted' : 'sr-only'}
        id={purposeId}
      >
        {purposeText}
      </p>
      {capture.notice && (
        <p role="alert" className="col-span-2">
          {capture.notice}
        </p>
      )}
      <input
        ref={gallery}
        hidden
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={select}
        data-testid={`${purpose}-input-gallery`}
      />
      <input
        ref={camera}
        onClick={capture.onClick}
        hidden
        type="file"
        accept={accept}
        capture={purpose === 'identity' ? 'environment' : 'user'}
        disabled={disabled}
        onChange={select}
        data-testid={`${purpose}-input-camera`}
      />
      <ProviderButton
        shape="onboarding"
        tone="secondary"
        disabled={disabled}
        className="min-w-0 px-1"
        data-testid={`${purpose}-choose-file`}
        onClick={() => gallery.current?.click()}
      >
        <Images size={17} aria-hidden="true" className="shrink-0 text-pv-accent" />
        <span>{copy.choose}</span>
        <span className="sr-only">
          {' '}
          {replacing ? copy.replace : ''} {label}
        </span>
      </ProviderButton>
      <ProviderButton
        shape="onboarding"
        tone="secondary"
        disabled={disabled}
        className="min-w-0 px-1"
        title={nativeRuntime ? undefined : purposeText}
        aria-describedby={purposeId}
        data-testid={`${purpose}-take-photo`}
        onClick={() => camera.current?.click()}
      >
        <Camera size={17} aria-hidden="true" className="shrink-0 text-pv-accent" />
        <span>{copy.takePhoto}</span>
        <span className="sr-only"> {label}</span>
      </ProviderButton>
    </div>
  );
}
