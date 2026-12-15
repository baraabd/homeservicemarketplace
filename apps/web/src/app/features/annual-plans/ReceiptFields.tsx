import { useEffect, useState } from 'react';
import { Camera, ImagePlus } from 'lucide-react';
import { normalizeDecimalDigits } from '../../../lib/normalize-decimal-digits';
import { RequestMediaGallery } from '../../components/ds/RequestMediaGallery';
import { useLang } from '../../i18n/LanguageContext';

interface ReceiptFieldsProps {
  reference: string;
  onReference: (value: string) => void;
  invalidRef: boolean;
  invalidFile: boolean;
  onFile: (value: File) => void;
  file?: File;
  office: boolean;
}

export function ReceiptFields({
  reference,
  onReference,
  invalidRef,
  file,
  onFile,
  invalidFile,
  office,
}: ReceiptFieldsProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [preview, setPreview] = useState<string>();
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  return (
    <>
      <label>
        {office
          ? ar
            ? 'رقم إيصال المكتب'
            : 'Office receipt number'
          : ar
            ? 'مرجع التحويل'
            : 'Transfer reference'}
        <input
          dir="ltr"
          autoComplete="off"
          required
          maxLength={100}
          minLength={3}
          value={reference}
          aria-invalid={Boolean(reference && invalidRef)}
          onChange={(e) => onReference(normalizeDecimalDigits(e.target.value))}
        />
      </label>
      {reference && invalidRef && (
        <p role="alert" className="ap-hint">
          {ar
            ? 'أدخل 3 إلى 100 خانة من الأحرف الإنجليزية أو الأرقام أو الرموز . / _ -'
            : 'Use 3–100 English letters, digits or . / _ -'}
        </p>
      )}
      <div className="ap-attachments">
        {([false, true] as const).map((camera) => (
          <label key={String(camera)} className="ap-button ap-file">
            {camera ? <Camera size={19} aria-hidden /> : <ImagePlus size={19} aria-hidden />}
            {camera
              ? ar
                ? 'التقاط بالكاميرا'
                : 'Take a photo'
              : ar
                ? 'صورة الإيصال'
                : 'Receipt image'}
            <input
              type="file"
              accept="image/png,image/jpeg"
              capture={camera ? 'environment' : undefined}
              onChange={(event) => {
                const attachment = event.target.files?.[0];
                if (!attachment) return;
                onFile(attachment);
                setPreview(URL.createObjectURL(attachment));
                event.target.value = '';
              }}
            />
          </label>
        ))}
      </div>
      <p className="ap-hint">{ar ? 'PNG أو JPEG حتى 5 ميغابايت' : 'PNG or JPEG up to 5 MB'}</p>
      {invalidFile ? (
        <p role="alert" className="ap-notice ap-bad">
          {ar
            ? 'اختر صورة صالحة ضمن الحد المسموح.'
            : 'Choose an image in the accepted format and size.'}
        </p>
      ) : (
        file &&
        preview && (
          <div className="ap-name">
            <RequestMediaGallery
              urls={[preview]}
              previewLang={lang}
              ariaLabel={ar ? 'معاينة الإيصال' : 'Receipt preview'}
            />
            <bdi className="ap-hint">{file.name}</bdi>
          </div>
        )
      )}
    </>
  );
}
