import { Plus, X } from 'lucide-react';
import {
  isSypPaymentText,
  isReservedAnnualGateway,
  isApplePay,
  type AnnualPaymentMethod,
} from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { securePaymentUrl } from './payment-method-media';
import { emptyDestination, kindLabel, paymentKinds, type PaymentKind } from './payment-settings';

type Props = {
  method: AnnualPaymentMethod;
  patch: (values: Partial<AnnualPaymentMethod>) => void;
};

export function MethodFields({ method, patch }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const sypUrl = isSypPaymentText(method.checkoutUrl) && !method.checkoutUrl.includes('{amount}');
  return (
    <>
      <div className="ap-grid">
        <label>
          {ar ? 'اسم الوسيلة بالعربية' : 'Arabic method name'}
          <input
            required
            dir="rtl"
            maxLength={64}
            aria-invalid={!isSypPaymentText(method.nameAr)}
            value={method.nameAr}
            onChange={(e) => patch({ nameAr: e.target.value })}
          />
        </label>
        <label>
          {ar ? 'اسم الوسيلة بالإنجليزية' : 'English method name'}
          <input
            required
            dir="ltr"
            maxLength={64}
            aria-invalid={!isSypPaymentText(method.nameEn)}
            value={method.nameEn}
            onChange={(e) => patch({ nameEn: e.target.value })}
          />
        </label>
      </div>
      {![method.nameAr, method.nameEn, method.officeAddress].every(isSypPaymentText) && (
        <p className="ap-notice ap-bad" role="alert">
          {ar
            ? 'احذف أي عملة غير الليرة السورية من اسم الوسيلة وعنوان المكتب.'
            : 'Remove currencies other than SYP from the payment method name and office address.'}
        </p>
      )}
      <label>
        {ar ? 'طريقة الدفع' : 'Payment type'}
        <select
          disabled={Boolean(method.rail)}
          value={method.kind}
          onChange={(e) => patch({ ...emptyDestination, kind: e.target.value as PaymentKind })}
        >
          {paymentKinds.map((kind) => (
            <option value={kind} key={kind}>
              {kindLabel(kind, lang)}
            </option>
          ))}
        </select>
      </label>
      {method.kind === 'LINK' && (
        <>
          <label>
            {ar ? 'رابط الدفع المعتمد' : 'Approved checkout URL'}
            <input
              dir="ltr"
              type="url"
              required={method.enabled}
              pattern="https://.+"
              placeholder="https://…"
              maxLength={2048}
              aria-invalid={!sypUrl}
              value={method.checkoutUrl}
              onChange={(e) => patch({ checkoutUrl: e.target.value.trim() })}
            />
          </label>
          <p className="ap-hint">
            {ar
              ? 'استخدم رابطًا عامًا دون مفاتيح سرية. يمكن إدراج {amountSyp} للمبلغ بالليرة السورية و{plan} لرمز الباقة في المسار أو الاستعلام.'
              : 'Use a public link with no secrets. The path or query may include {amountSyp} for the SYP amount and {plan} for the plan code.'}
          </p>
          {!sypUrl && (
            <p className="ap-notice ap-bad" role="alert">
              {ar
                ? 'استخدم رابط دفع بالليرة السورية فقط وأدرج {amountSyp} لمبلغ الباقة.'
                : 'Use a payment link in SYP only and {amountSyp} for the plan price.'}
            </p>
          )}
          {sypUrl && method.checkoutUrl && !securePaymentUrl(method.checkoutUrl) && (
            <p className="ap-notice ap-bad" role="alert">
              {ar ? 'تحقّق من رابط HTTPS واسم النطاق.' : 'Check the HTTPS URL and domain.'}
            </p>
          )}
        </>
      )}
      {isApplePay(method) && (method.countryCode !== 'SA' || method.kind !== 'LINK') && (
        <p className="ap-notice ap-bad" role="alert">
          {ar
            ? 'لا يمكن تفعيل هذه المحفظة لهذا البلد وطريقة الدفع. اختر وسيلة محلية أخرى.'
            : 'This wallet is unavailable for this market and payment type. Choose another local method.'}
        </p>
      )}
      {isReservedAnnualGateway(method) && (
        <p className="ap-notice ap-bad" role="alert">
          {ar
            ? 'Stripe غير متاح حاليًا. اختر اسمًا ورابطًا لوسيلة أخرى.'
            : 'Stripe is unavailable. Use another method and destination.'}
        </p>
      )}
      {method.kind === 'OFFICE' && <OfficeFields method={method} patch={patch} />}
    </>
  );
}

function OfficeFields({ method, patch }: Props) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const photos = method.officePhotos;
  return (
    <>
      <label>
        {ar ? 'عنوان المكتب' : 'Office address'}
        <textarea
          dir="auto"
          maxLength={500}
          required={method.enabled}
          aria-invalid={!isSypPaymentText(method.officeAddress)}
          value={method.officeAddress}
          onChange={(e) => patch({ officeAddress: e.target.value })}
        />
      </label>
      <div className="ap-stack ap-payment-photos">
        <p className="ap-hint">
          {ar
            ? 'أضف من صورة إلى ست صور لواجهة المكتب بروابط HTTPS من نطاق وسائط معتمد. تحقق من ظهورها في المعاينة.'
            : 'Add 1–6 HTTPS photos of the office exterior from an approved media domain. Check each image in the preview.'}
        </p>
        {photos.map((url, i) => (
          <div className="ap-name" key={i}>
            <label>
              {ar ? 'رابط صورة الواجهة' : 'Exterior photo URL'} {i + 1}
              <input
                dir="ltr"
                type="url"
                pattern="https://.+"
                maxLength={2048}
                required
                value={url}
                onChange={(e) =>
                  patch({
                    officePhotos: photos.map((photo, index) =>
                      index === i ? e.target.value.trim() : photo,
                    ),
                  })
                }
              />
            </label>
            <button
              type="button"
              className="ap-button"
              aria-label={`${ar ? 'حذف الصورة' : 'Remove photo'} ${i + 1}`}
              onClick={() => patch({ officePhotos: photos.filter((_, index) => index !== i) })}
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        ))}
        {photos.length < 6 && (
          <button
            type="button"
            className="ap-button"
            onClick={() => patch({ officePhotos: [...photos, ''] })}
          >
            <Plus size={16} aria-hidden />
            {ar ? 'إضافة صورة للواجهة' : 'Add exterior photo'}
          </button>
        )}
      </div>
    </>
  );
}
