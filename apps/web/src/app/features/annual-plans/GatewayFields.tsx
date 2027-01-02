import { useState } from 'react';
import {
  isSypPaymentText,
  type AnnualPaymentMethod,
  type ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';

import { imageSource, securePaymentUrl } from './payment-method-media';
import { isCountryMethod, isShamCash, methodName, validInstructions } from './payment-settings';
import { PaymentInstructions } from './PaymentInstructions';
import { MethodFields } from './PaymentDestinationFields';
import { ShamCashWallet, WalletQrGenerator } from './ShamCashWallet';
import { importWalletCode, readWalletCode, walletCode } from './shamcash-wallet';
import { bamrakWallet } from './shamcash-preset';

interface TransferProps {
  config: ShamCashConfig;
  methodLabel?: string;
  onValidityChange?: (valid: boolean) => void;
}

function TransferQr({ config, methodLabel, onValidityChange }: TransferProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed' | 'mismatch'>('loading');
  const shamCash = !isCountryMethod(config) || isShamCash(config);
  const wallet = shamCash && walletCode.test(config.recipientLabel);
  const available = imageSource(config.qrImageUrl) && status !== 'failed' && status !== 'mismatch';

  async function loaded(image: HTMLImageElement) {
    if (wallet) {
      const decoded = await readWalletCode(image).catch(() => null);
      // A slow decode must never validate an image that was already replaced.
      if (!image.isConnected) return;
      if (decoded !== config.recipientLabel) {
        setStatus('mismatch');
        onValidityChange?.(false);
        return;
      }
    }
    setStatus('loaded');
    onValidityChange?.(true);
  }

  const image = available ? (
    <img
      className="ap-qr"
      src={config.qrImageUrl}
      referrerPolicy="no-referrer"
      alt={
        methodLabel
          ? ar
            ? `رمز التحويل عبر ${methodLabel}`
            : `${methodLabel} transfer QR code`
          : ar
            ? 'رمز التحويل عبر شام كاش'
            : 'ShamCash transfer QR code'
      }
      crossOrigin={wallet && config.qrImageUrl.startsWith('https:') ? 'anonymous' : undefined}
      aria-hidden={wallet && status !== 'loaded'}
      onLoad={(event) => void loaded(event.currentTarget)}
      onError={() => {
        setStatus('failed');
        onValidityChange?.(false);
      }}
    />
  ) : (
    <p className="ap-notice ap-wait" role={config.qrImageUrl ? 'alert' : undefined}>
      {status === 'mismatch'
        ? ar
          ? 'تعذّر التحقق من تطابق الرمز مع كود المحفظة. لا تحوّل أي مبلغ.'
          : 'Unable to verify that the QR matches the wallet. Do not send funds.'
        : ar
          ? 'صورة رمز QR غير متاحة.'
          : 'QR code image unavailable.'}
    </p>
  );
  if (wallet && available) {
    return (
      <ShamCashWallet
        key={config.recipientLabel}
        code={config.recipientLabel}
        ready={status === 'loaded'}
      >
        {image}
      </ShamCashWallet>
    );
  }
  return (
    <>
      {image}
      {!wallet && (
        <strong>
          <bdi>{config.recipientLabel}</bdi>
        </strong>
      )}
    </>
  );
}

export function TransferInstructions({ config, methodLabel, onValidityChange }: TransferProps) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const instructions = ar
    ? config.instructionsAr || config.instructionsEn
    : config.instructionsEn || config.instructionsAr;
  return (
    <section className="ap-transfer ap-stack">
      <h4>
        {methodLabel ? (
          <>
            {ar ? 'المستلم' : 'Recipient'} · <bdi>{methodLabel}</bdi>
          </>
        ) : ar ? (
          'حساب شام كاش المستلم'
        ) : (
          'ShamCash recipient'
        )}
      </h4>
      <TransferQr
        key={
          walletCode.test(config.recipientLabel)
            ? `${config.recipientLabel}:${config.qrImageUrl}`
            : config.qrImageUrl
        }
        config={config}
        methodLabel={methodLabel}
        onValidityChange={onValidityChange}
      />
      {instructions && validInstructions(config) && <p className="ap-lines">{instructions}</p>}
    </section>
  );
}

export function GatewayFields({
  config,
  patch,
  onValidityChange,
}: {
  config: ShamCashConfig;
  patch: (values: Partial<AnnualPaymentMethod>) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const method = isCountryMethod(config) ? config : null;
  const qr = !method || method.kind === 'QR';
  const wallet = !method && walletCode.test(config.recipientLabel);
  const [fileError, setFileError] = useState(false);
  const [reading, setReading] = useState(false);
  const [importFailed, setImportFailed] = useState(false);

  async function importScreenshot(file?: File) {
    if (!file) return;
    setReading(true);
    setImportFailed(false);
    const recipientLabel = await importWalletCode(file).catch(() => null);
    setReading(false);
    if (!recipientLabel) {
      setImportFailed(true);
      return;
    }
    setFileError(false);
    onValidityChange(false);
    patch({ recipientLabel, qrImageUrl: '' });
  }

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
        <legend>{ar ? 'خيارات الدفع' : 'Payment options'}</legend>
        <label className="ap-check">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
          {method
            ? ar
              ? 'تفعيل الوسيلة في هذا البلد'
              : 'Enable method in this country'
            : ar
              ? 'إتاحة الدفع عبر شام كاش'
              : 'Enable ShamCash transfers'}
        </label>
        {!config.enabled && (
          <p className="ap-hint">
            {ar
              ? 'سيبقى هذا الخيار مخفيًا عن المهنيين حتى تفعيله.'
              : 'Hidden from providers until enabled.'}
          </p>
        )}
        {method && (
          <MethodFields
            method={method}
            patch={(values) => {
              if (values.kind) onValidityChange(false);
              patch(values);
            }}
          />
        )}
        {!method && (
          <>
            <div className="ap-wallet-preset">
              <strong>{ar ? 'محفظة بأمرك' : 'BAmrak wallet'}</strong>
              <bdi dir="ltr">{bamrakWallet.recipientLabel}</bdi>
              <p className="ap-hint">
                {ar
                  ? 'لن يتغيّر حساب الاستلام قبل تأكيد المستلم وحفظ التغييرات.'
                  : 'The receiving account changes only after you confirm and save.'}
              </p>
              <button
                type="button"
                className="ap-button ap-primary"
                disabled={
                  config.qrImageUrl === bamrakWallet.qrImageUrl &&
                  config.recipientLabel === bamrakWallet.recipientLabel
                }
                onClick={() => {
                  setFileError(false);
                  setImportFailed(false);
                  onValidityChange(false);
                  patch(bamrakWallet);
                }}
              >
                {ar ? 'معاينة رمز بأمرك' : 'Preview BAmrak QR'}
              </button>
            </div>
            <label>
              {ar ? 'استيراد كود المحفظة من صورة' : 'Import wallet code from image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  void importScreenshot(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            <p className="ap-hint">
              {ar
                ? 'اختر لقطة شاشة واضحة حتى 5 ميغابايت. تُقرأ على جهازك دون رفعها.'
                : 'Choose a clear screenshot up to 5 MB. It is read on this device only.'}
            </p>
            {importFailed && (
              <p role="alert" className="ap-notice ap-bad">
                {ar
                  ? 'تعذّرت قراءة المحفظة. اختر صورة أوضح أو ألصق الكود.'
                  : 'Wallet unreadable. Choose a clearer image or paste the code.'}
              </p>
            )}
          </>
        )}
        <label>
          {ar ? 'اسم أو رقم حساب المستلم' : 'Recipient name or account number'}
          <input
            dir="auto"
            required={config.enabled}
            maxLength={128}
            aria-invalid={!isSypPaymentText(config.recipientLabel)}
            value={config.recipientLabel}
            onChange={(e) => {
              setImportFailed(false);
              const value = e.target.value;
              const recipientLabel =
                !method && walletCode.test(value.trim()) ? value.trim() : value;
              // Never pair an edited wallet with the previous recipient's image.
              if (!method && (wallet || walletCode.test(recipientLabel))) {
                onValidityChange(false);
                setFileError(false);
                patch({ recipientLabel, qrImageUrl: '' });
              } else patch({ recipientLabel });
            }}
          />
        </label>
        {!isSypPaymentText(config.recipientLabel) && (
          <p className="ap-notice ap-bad" role="alert">
            {ar ? 'استخدم حساب مستلم بالليرة السورية فقط.' : 'Use a recipient account in SYP only.'}
          </p>
        )}
        {!method && !wallet && (
          <p className="ap-hint">
            {ar
              ? 'ألصق كود المحفظة المكوّن من 32 حرفًا لإنشاء رمز شام كاش.'
              : 'Paste the 32-character wallet code to generate a ShamCash QR.'}
          </p>
        )}
        {wallet ? (
          <>
            {config.qrImageUrl ? (
              <button
                type="button"
                className="ap-button"
                onClick={() => {
                  onValidityChange(false);
                  patch({ qrImageUrl: '' });
                }}
              >
                {ar ? 'استبدال صورة الرمز' : 'Replace QR image'}
              </button>
            ) : (
              <WalletQrGenerator
                key={config.recipientLabel}
                code={config.recipientLabel}
                onCreate={(qrImageUrl) => patch({ qrImageUrl })}
              />
            )}
            <p className="ap-hint">
              {ar
                ? 'يُستخدم كود المحفظة نفسه للمسح والنسخ والمشاركة. تحقّق من المستلم قبل الحفظ.'
                : 'Scanning, copying and sharing use the same wallet code. Verify it before saving.'}
            </p>
          </>
        ) : qr ? (
          <>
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
          </>
        ) : null}
        {method?.kind === 'TRANSFER' && (
          <p className="ap-hint">
            {ar
              ? 'أضف تعليمات الدفع بلغة واحدة على الأقل قبل التفعيل.'
              : 'Add instructions in at least one language before enabling.'}
          </p>
        )}
        <label>
          {ar ? 'تعليمات التحويل بالعربية' : 'Arabic instructions'}
          <textarea
            dir="rtl"
            maxLength={1000}
            aria-invalid={!isSypPaymentText(config.instructionsAr)}
            value={config.instructionsAr}
            onChange={(e) => patch({ instructionsAr: e.target.value })}
          />
        </label>
        <label>
          {ar ? 'تعليمات التحويل بالإنجليزية' : 'English instructions'}
          <textarea
            dir="ltr"
            maxLength={1000}
            aria-invalid={!isSypPaymentText(config.instructionsEn)}
            value={config.instructionsEn}
            onChange={(e) => patch({ instructionsEn: e.target.value })}
          />
        </label>
        {(!isSypPaymentText(config.instructionsAr) || !isSypPaymentText(config.instructionsEn)) && (
          <p className="ap-notice ap-bad" role="alert">
            {ar
              ? 'اكتب تعليمات التحويل بالليرة السورية فقط في اللغتين.'
              : 'Write both sets of transfer instructions in SYP only.'}
          </p>
        )}
      </fieldset>
      <aside className="ap-preview ap-stack">
        <h4>{ar ? 'معاينة بيانات التحويل' : 'Transfer preview'}</h4>
        {method && !qr ? (
          <>
            <PaymentInstructions method={method} sandbox />
            {method.kind === 'LINK' &&
              isSypPaymentText(method.checkoutUrl) &&
              securePaymentUrl(method.checkoutUrl) && (
                <bdi dir="ltr">{new URL(method.checkoutUrl).host}</bdi>
              )}
          </>
        ) : (
          <TransferInstructions
            config={config}
            methodLabel={method ? methodName(method, lang) : undefined}
            onValidityChange={onValidityChange}
          />
        )}
        {qr && (
          <p className="ap-hint">
            {ar
              ? 'امسح الرمز وتحقق من حساب المستلم قبل تفعيل الدفع.'
              : 'Scan the code and verify the recipient before enabling transfers.'}
          </p>
        )}
      </aside>
    </div>
  );
}
