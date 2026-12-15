import { useState } from 'react';
import { Building2, ExternalLink, Landmark, MapPin, QrCode } from 'lucide-react';
import type { AnnualPaymentMethod, AnnualPlan } from '@homeservicemarketplace/contracts';
import { RequestMediaGallery } from '../../components/ds/RequestMediaGallery';
import { useLang } from '../../i18n/LanguageContext';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';
import { kindLabel, methodName } from './payment-settings';
import { securePaymentUrl } from './payment-method-media';

import './checkout.css';

const icons = { QR: QrCode, TRANSFER: Landmark, OFFICE: Building2, LINK: ExternalLink };

export function MethodPicker({
  methods,
  selected,
  onSelect,
}: {
  methods: AnnualPaymentMethod[];
  selected?: AnnualPaymentMethod;
  onSelect: (method: AnnualPaymentMethod) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  return (
    <fieldset>
      <legend>
        {ar ? 'طريقة الدفع' : 'Payment method'} · {countryName(methods[0].countryCode, lang)}
      </legend>
      <div className="ap-methods">
        {methods.map((method) => {
          const Icon = icons[method.kind];
          return (
            <label key={method.id} className="ap-method">
              <Icon size={21} aria-hidden />
              <span>
                <bdi>{methodName(method, lang)}</bdi>
                <small className="ap-hint">{kindLabel(method.kind, lang)}</small>
              </span>
              <input
                type="radio"
                name="method"
                value={method.id}
                checked={selected?.id === method.id}
                onChange={() => onSelect(method)}
                required
              />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function HostedPayment({
  method,
  plan,
  sandbox,
}: {
  method: AnnualPaymentMethod;
  plan: AnnualPlan;
  sandbox: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [testDestination, setTestDestination] = useState(false);
  if (method.checkoutUrl.includes('{amountSyp}') && !method.sypPerUsd) return null;
  const href = method.checkoutUrl
    .replace(/\{amount\}/g, plan.annualPriceUsd.toFixed(2))
    .replace(/\{amountSyp\}/g, String(Math.round(plan.annualPriceUsd * (method.sypPerUsd ?? 0))))
    .replace(/\{plan\}/g, encodeURIComponent(plan.code));
  if (!securePaymentUrl(href)) return null;
  return (
    <>
      <p className="ap-hint">
        {ar
          ? 'تُفتح صفحة الدفع في نافذة جديدة. عُد إلى هنا لإرفاق الإيصال بعد الدفع.'
          : 'Payment opens in a new tab. Come back here to attach the receipt after paying.'}
      </p>
      <bdi dir="ltr">{new URL(href).host}</bdi>
      {sandbox && (
        <label className="ap-check">
          <input
            type="checkbox"
            checked={testDestination}
            onChange={(event) => setTestDestination(event.target.checked)}
          />
          {ar
            ? 'تحقّقت من أن هذا الرابط لبيئة اختبار، ولن أرسل أموالًا حقيقية.'
            : 'I verified this is a test destination and will not send real funds.'}
        </label>
      )}
      {(!sandbox || testDestination) && (
        <a
          className="ap-button"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          {ar ? 'فتح صفحة الدفع' : 'Open payment page'}
          <ExternalLink size={16} aria-hidden />
        </a>
      )}
    </>
  );
}

export function PaymentInstructions({
  method,
  plan,
  sandbox,
}: {
  method: AnnualPaymentMethod;
  plan?: AnnualPlan;
  sandbox: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const instructions = ar
    ? method.instructionsAr || method.instructionsEn
    : method.instructionsEn || method.instructionsAr;
  const office = method.kind === 'OFFICE';
  return (
    <section className="ap-stack ap-transfer">
      <h4>{office ? (ar ? 'مكتب الدفع' : 'Payment office') : ar ? 'المستلم' : 'Recipient'}</h4>
      <strong>
        <bdi>{method.recipientLabel}</bdi>
      </strong>
      {office && (
        <>
          <p className="ap-lines">
            <MapPin className="inline" size={16} aria-hidden /> <bdi>{method.officeAddress}</bdi>
          </p>
          <RequestMediaGallery
            previewLang={lang}
            urls={method.officePhotos.filter(securePaymentUrl)}
            ariaLabel={ar ? 'صور المكتب' : 'Office photos'}
            thumbClassName="h-28 w-36 rounded-xl object-cover"
          />
          <p className="ap-hint">
            {ar
              ? 'اطلب إيصالًا مرقّمًا عند الدفع وأرفق صورته هنا.'
              : 'Ask for a numbered receipt at the office and attach a photo here.'}
          </p>
        </>
      )}
      {instructions && (
        <p className="ap-lines">
          <bdi>{instructions}</bdi>
        </p>
      )}
      {method.kind === 'LINK' && plan && (
        <HostedPayment method={method} plan={plan} sandbox={sandbox} />
      )}
    </section>
  );
}
