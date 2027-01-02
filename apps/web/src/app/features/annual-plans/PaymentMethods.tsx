import type { AnnualPaymentMethod, ShamCashConfig } from '@homeservicemarketplace/contracts';
import {
  Building2,
  CheckCircle2,
  Globe2,
  Landmark,
  Link2,
  LockKeyhole,
  Pencil,
  Plus,
  QrCode,
} from 'lucide-react';
import { localMarketSimulation } from '../../../runtime/commercial-market';
import { COUNTRY_DIAL_CODES } from '../../../lib/country-dial-codes';
import { useLang } from '../../i18n/LanguageContext';
import { countryName } from '../provider-onboarding-v2/copy/market-copy';
import {
  isCountryMethod,
  kindLabel,
  methodName,
  newMethod,
  type PaymentKind,
} from './payment-settings';
import './payment-methods.css';

type Preset = [PaymentKind, string, string, AnnualPaymentMethod['rail']?];

const templates: Record<string, Preset[]> = {
  SY: [
    ['QR', 'سيريتل كاش', 'Syriatel Cash', 'SYRIATEL_CASH'],
    ['LINK', 'بايميرا', 'Paymera'],
  ],
  SA: [
    ['LINK', 'مدى', 'mada'],
    ['LINK', 'Apple Pay', 'Apple Pay'],
    ['LINK', 'STC Pay', 'STC Pay'],
    ['LINK', 'Samsung Pay', 'Samsung Pay'],
    ['LINK', 'Google Pay', 'Google Pay'],
    ['LINK', 'Visa', 'Visa'],
    ['LINK', 'Mastercard', 'Mastercard'],
    ['LINK', 'American Express', 'American Express'],
    ['LINK', 'تابي', 'Tabby'],
    ['LINK', 'تمارا', 'Tamara'],
    ['LINK', 'سداد', 'SADAD'],
    ['TRANSFER', 'الدفع عند الاستلام', 'Cash on delivery'],
  ],
};
const common: Preset[] = [
  ['TRANSFER', 'تحويل بنكي', 'Bank transfer'],
  ['OFFICE', 'نقدًا في المكتب', 'Cash at the office'],
];
const icons = { QR: QrCode, TRANSFER: Landmark, OFFICE: Building2, LINK: Link2 };

export function PaymentMethods({
  shamCash,
  methods,
  country: selectedCountry,
  onCountry,
  onEdit,
}: {
  shamCash: ShamCashConfig;
  methods: AnnualPaymentMethod[];
  country: string;
  onCountry: (country: string) => void;
  onEdit: (config: ShamCashConfig | AnnualPaymentMethod) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const simulation = localMarketSimulation();
  const country = simulation ? selectedCountry : 'SY';
  const countries = simulation
    ? new Set([
        'SY',
        'SA',
        ...methods.map((m) => m.countryCode),
        ...COUNTRY_DIAL_CODES.map(({ iso2 }) => iso2),
      ])
    : null;
  const configured = methods.filter((m) => m.countryCode === country);
  const local: ShamCashConfig[] = country === 'SY' ? [shamCash, ...configured] : configured;
  const count = local.filter((m) => m.enabled).length;
  const presets = [...(templates[country] ?? []), ...common].filter(
    ([, , name]) => !configured.some((m) => m.nameEn.toLowerCase() === name.toLowerCase()),
  );

  return (
    <section className="ap-stack ap-admin-methods">
      <div className="ap-card ap-stack">
        <div className="ap-row">
          <div>
            <h3>
              {simulation
                ? ar
                  ? 'وسائل الدفع حسب البلد'
                  : 'Payment methods by country'
                : ar
                  ? 'وسائل الدفع في سوريا'
                  : 'Payment methods in Syria'}
            </h3>
            <p className="ap-hint">
              {simulation
                ? ar
                  ? 'تظهر للمهني الوسائل المفعّلة في بلده المسجّل فقط.'
                  : 'Providers see only enabled methods for their registered country.'
                : ar
                  ? 'يدفع المهني اشتراكه بالليرة السورية عبر الوسائل المفعّلة فقط.'
                  : 'Providers pay in Syrian pounds (SYP) using enabled methods.'}
            </p>
          </div>
          {countries && (
            <label>
              <span className="ap-name">
                <Globe2 size={16} aria-hidden /> {ar ? 'بلد المهني' : 'Provider country'}
              </span>
              <select value={country} onChange={(e) => onCountry(e.target.value)}>
                {Array.from(countries, (code) => (
                  <option key={code} value={code}>
                    {countryName(code, lang)} · {code}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="ap-row" aria-live="polite">
          <h4>{countryName(country, lang)}</h4>
          <span className={count ? 'ap-chip ap-good' : 'ap-chip ap-wait'}>
            {ar ? 'المفعّلة' : 'Enabled'} · {count} / {local.length}
          </span>
        </div>
        {!count && (
          <p className="ap-notice ap-wait">
            {ar
              ? 'لا يمكن شراء باقة هنا حتى تفعيل وسيلة دفع.'
              : 'Purchases are paused here until a method is enabled.'}
          </p>
        )}
        <ul className="ap-method-list">
          {local.map((method) => {
            const kind = isCountryMethod(method) ? method.kind : 'QR';
            const Icon = icons[kind];
            const name = methodName(method, lang);
            return (
              <li className="ap-row" key={isCountryMethod(method) ? method.id : 'shamcash'}>
                <div className="ap-name">
                  <span className="ap-admin-method-icon">
                    <Icon size={20} aria-hidden />
                  </span>
                  <div>
                    <strong>
                      <bdi>{name}</bdi>
                    </strong>
                    <p className="ap-hint">
                      {kindLabel(kind, lang)} · {ar ? 'إصدار' : 'Version'} {method.version}
                    </p>
                  </div>
                </div>
                <div className="ap-name">
                  {method.enabled ? (
                    <span className="ap-chip ap-good">
                      <CheckCircle2 size={15} aria-hidden /> {ar ? 'مفعّلة' : 'Enabled'}
                    </span>
                  ) : (
                    <span className="ap-chip">{ar ? 'متوقفة' : 'Off'}</span>
                  )}
                  <button
                    className="ap-button"
                    type="button"
                    aria-label={`${ar ? 'تعديل' : 'Edit'} ${name}`}
                    onClick={() => onEdit(method)}
                  >
                    <Pencil size={15} aria-hidden /> {ar ? 'تعديل' : 'Edit'}
                  </button>
                </div>
              </li>
            );
          })}
          <li className="ap-row ap-hint">
            <span className="ap-name">
              <LockKeyhole size={16} aria-hidden /> Stripe
            </span>
            <span>{ar ? 'غير متاح حاليًا' : 'Currently unavailable'}</span>
          </li>
        </ul>
      </div>
      <section className="ap-card ap-stack">
        <div className="ap-row">
          <h4>{ar ? 'إضافة وسيلة دفع' : 'Add payment method'}</h4>
          <button
            className="ap-button ap-primary"
            type="button"
            onClick={() => onEdit(newMethod(country, 'TRANSFER'))}
          >
            <Plus size={16} aria-hidden />
            {ar ? 'وسيلة مخصّصة' : 'Custom method'}
          </button>
        </div>
        <p className="ap-hint">
          {ar
            ? 'ابدأ بقالب وأدخل بيانات حسابك المعتمد. تتطلب جميع الطرق مراجعة الإيصال يدويًا حتى عند الدفع عبر رابط.'
            : 'Choose a template and enter your approved account details. Every method requires manual receipt review, including payment links.'}
        </p>
        <div className="ap-method-presets">
          {presets.map(([kind, nameAr, nameEn, rail]) => (
            <button
              type="button"
              className="ap-button"
              key={nameEn}
              onClick={() =>
                onEdit({
                  ...newMethod(country, kind, nameAr, nameEn),
                  ...(rail ? { rail } : {}),
                  ...(nameEn === 'Apple Pay' ? { instrument: 'APPLE_PAY' as const } : {}),
                })
              }
            >
              <Plus size={15} aria-hidden />
              <bdi>{ar ? nameAr : nameEn}</bdi>
            </button>
          ))}
        </div>
      </section>
    </section>
  );
}
