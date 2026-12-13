import { useState } from 'react';
import type { ShamCashConfig } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';

function imageSource(value: string) {
  return /^data:image\/(png|jpeg);base64,/i.test(value) || /^https:\/\//i.test(value);
}

export function TransferInstructions({
  config,
  onValidityChange,
}: {
  config: ShamCashConfig;
  onValidityChange?: (valid: boolean) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [failedUrl, setFailedUrl] = useState<string>();
  const instructions = ar ? config.instructionsAr : config.instructionsEn;
  return (
    <section className="ap-transfer ap-stack">
      <h4>{ar ? 'حساب شام كاش المستلم' : 'ShamCash recipient'}</h4>
      {imageSource(config.qrImageUrl) && failedUrl !== config.qrImageUrl ? (
        <img
          className="ap-qr"
          key={config.qrImageUrl}
          src={config.qrImageUrl}
          referrerPolicy="no-referrer"
          alt={ar ? 'رمز التحويل عبر شام كاش' : 'ShamCash transfer QR code'}
          onLoad={() => onValidityChange?.(true)}
          onError={() => {
            setFailedUrl(config.qrImageUrl);
            onValidityChange?.(false);
          }}
        />
      ) : (
        <p className="ap-notice ap-wait">
          {ar ? 'صورة رمز QR غير متاحة.' : 'QR code image unavailable.'}
        </p>
      )}
      <strong>
        <bdi>{config.recipientLabel}</bdi>
      </strong>
      {instructions && <p className="ap-lines">{instructions}</p>}
      {config.sypPerUsd !== null && (
        <p className="ap-hint">
          {ar ? 'سعر استرشادي للدولار' : 'Indicative rate per USD'} ·{' '}
          {config.sypPerUsd.toLocaleString(lang)} {ar ? 'ل.س' : 'SYP'}
        </p>
      )}
    </section>
  );
}

export function GatewayFields({
  config,
  patch,
  onValidityChange,
}: {
  config: ShamCashConfig;
  patch: (values: Partial<ShamCashConfig>) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [fileError, setFileError] = useState(false);
  const [reading, setReading] = useState(false);
  function chooseFile(file?: File) {
    if (!file) return;
    onValidityChange(false);
    patch({ qrImageUrl: '' });
    setFileError(false);
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 48000 || !file.size) {
      setFileError(true);
      return;
    }
    const reader = new FileReader();
    setReading(true);
    reader.onloadend = () => {
      setReading(false);
      if (typeof reader.result === 'string' && imageSource(reader.result))
        patch({ qrImageUrl: reader.result });
      else setFileError(true);
    };
    reader.readAsDataURL(file);
  }
  return (
    <div className="ap-split">
      <fieldset className="ap-stack" disabled={reading}>
        <legend>{ar ? 'خيارات التحويل' : 'Transfer options'}</legend>
        <label className="ap-check">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          {ar ? 'إتاحة الدفع عبر شام كاش' : 'Enable ShamCash transfers'}
        </label>
        <label>
          {ar ? 'اسم أو رقم حساب المستلم' : 'Recipient name or account number'}
          <input
            dir="auto"
            required={config.enabled}
            maxLength={128}
            value={config.recipientLabel}
            onChange={(e) => patch({ recipientLabel: e.target.value })}
          />
        </label>
        <label>
          {ar ? 'صورة QR ‏(PNG أو JPEG حتى 48 كيلوبايت)' : 'QR image (PNG or JPEG up to 48 kB)'}
          <input
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => {
              chooseFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {fileError && (
          <p role="alert" className="ap-notice ap-bad">
            {ar
              ? 'اختر صورة صالحة بحجم لا يتجاوز 48 كيلوبايت.'
              : 'Choose a valid image up to 48 kB.'}
          </p>
        )}
        <label>
          {ar ? 'أو رابط HTTPS لصورة الرمز' : 'Or HTTPS URL for the QR image'}
          <input
            dir="ltr"
            type="url"
            pattern="https://.+"
            maxLength={2048}
            value={config.qrImageUrl.startsWith('data:') ? '' : config.qrImageUrl}
            onChange={(e) => {
              setFileError(false);
              onValidityChange(false);
              patch({ qrImageUrl: e.target.value.trim() });
            }}
          />
        </label>
        {config.qrImageUrl && (
          <button
            className="ap-button"
            type="button"
            onClick={() => {
              onValidityChange(false);
              patch({ qrImageUrl: '' });
            }}
          >
            {ar ? 'حذف صورة الرمز' : 'Remove QR image'}
          </button>
        )}
        <label>
          {ar ? 'ليرات سورية لكل دولار (اختياري)' : 'SYP per USD (optional)'}
          <input
            dir="ltr"
            type="number"
            step="any"
            min="0.000001"
            max={10000000}
            value={config.sypPerUsd ?? ''}
            onChange={(e) =>
              patch({ sypPerUsd: e.target.value === '' ? null : e.target.valueAsNumber })
            }
          />
        </label>
        <label>
          {ar ? 'تعليمات التحويل بالعربية' : 'Arabic instructions'}
          <textarea
            dir="rtl"
            maxLength={1000}
            value={config.instructionsAr}
            onChange={(e) => patch({ instructionsAr: e.target.value })}
          />
        </label>
        <label>
          {ar ? 'تعليمات التحويل بالإنجليزية' : 'English instructions'}
          <textarea
            dir="ltr"
            maxLength={1000}
            value={config.instructionsEn}
            onChange={(e) => patch({ instructionsEn: e.target.value })}
          />
        </label>
      </fieldset>
      <aside className="ap-preview ap-stack">
        <h4>{ar ? 'معاينة بيانات التحويل' : 'Transfer preview'}</h4>
        <TransferInstructions config={config} onValidityChange={onValidityChange} />
        <p className="ap-hint">
          {ar
            ? 'امسح الرمز وتحقق من حساب المستلم قبل تفعيل الدفع.'
            : 'Scan the code and verify the recipient before enabling transfers.'}
        </p>
      </aside>
    </div>
  );
}
