import { formatSyp } from '../annual-plans/pricing';
import { useState } from 'react';
import { useLang } from '../../i18n/LanguageContext';
import { ProviderButton, ProviderCard, ProviderTextInput } from '../provider-ui';
import { emptyTileInputs, estimateTiles, tileFields, type TileField } from './tile-estimate';

const fields: { key: TileField; ar: string; en: string; example: string }[] = [
  { key: 'area', ar: 'المساحة (م²)', en: 'Area (m²)', example: '20' },
  { key: 'waste', ar: 'الهدر (%)', en: 'Waste (%)', example: '10' },
  { key: 'length', ar: 'طول البلاطة (سم)', en: 'Tile length (cm)', example: '60' },
  { key: 'width', ar: 'عرض البلاطة (سم)', en: 'Tile width (cm)', example: '60' },
  { key: 'perBox', ar: 'البلاطات في العلبة', en: 'Tiles per box', example: '4' },
  {
    key: 'boxPrice',
    ar: 'سعر العلبة (ليرة سورية، اختياري)',
    en: 'Box price (SYP, optional)',
    example: '180000',
  },
];

export default function TileCalculator() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const [values, setValues] = useState(emptyTileInputs);
  const [touched, setTouched] = useState<Partial<Record<TileField, boolean>>>({});
  const { invalid, result } = estimateTiles(values);

  return (
    <ProviderCard className="space-y-4 p-4">
      <p className="text-pv-body text-pv-muted">
        {ar
          ? 'أدخل المساحة ومقاس البلاطة. عدّل نسبة الهدر حسب طريقة التركيب.'
          : 'Enter the area and tile dimensions. Adjust the waste allowance to suit the pattern.'}
      </p>
      <div className="grid grid-cols-2 gap-3">
        {fields.map(({ key, example, ...label }) => {
          const { min, max, whole } = tileFields[key];
          const showError = invalid.includes(key) && touched[key];
          const format = whole
            ? ar
              ? 'عدد صحيح'
              : 'Whole number'
            : ar
              ? 'حتى منزلتين عشريتين'
              : 'Up to 2 decimals';
          return (
            <ProviderTextInput
              key={key}
              label={label[lang]}
              dir="ltr"
              inputMode={whole ? 'numeric' : 'decimal'}
              autoComplete="off"
              value={values[key]}
              placeholder={example}
              maxLength={14}
              error={showError ? `${format} (${min}–${max})` : undefined}
              onBlur={() => setTouched((prev) => ({ ...prev, [key]: true }))}
              onChange={(event) => {
                const value = event.target.value;
                setValues((prev) => ({ ...prev, [key]: value }));
              }}
            />
          );
        })}
      </div>
      <div
        role="status"
        aria-atomic="true"
        className="rounded-xl bg-pv-accent-subtle p-3 text-pv-body text-pv-text"
      >
        {result ? (
          <dl className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <dt>{ar ? 'البلاطات مع الهدر' : 'Tiles including waste'}</dt>
              <dd className="font-bold">{result.tiles}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt>{ar ? 'العلب المطلوبة' : 'Boxes to buy'}</dt>
              <dd className="font-bold">
                {result.boxes} ({result.packedTiles} {ar ? 'بلاطة' : 'tiles'})
              </dd>
            </div>
            {result.cost !== null && (
              <div className="flex items-center justify-between gap-3">
                <dt>{ar ? 'تكلفة البلاط' : 'Tile cost'}</dt>
                <dd className="font-bold text-end [overflow-wrap:anywhere]">
                  {formatSyp(result.cost, lang)}
                </dd>
              </div>
            )}
          </dl>
        ) : ar ? (
          'ستظهر الكميات هنا فور إكمال القياسات وبيانات العلبة.'
        ) : (
          'Enter the measurements and packing details to see quantities.'
        )}
      </div>
      <p className="text-pv-label text-pv-muted">
        {ar
          ? 'تقدير حسب المساحة، دون أجور التركيب أو المواد الأخرى. تُحسب القيم على جهازك فقط.'
          : 'Area estimate only. Excludes labour and other materials. Calculated on this device.'}
      </p>
      <ProviderButton
        tone="secondary"
        onClick={() => {
          setValues(emptyTileInputs);
          setTouched({});
        }}
      >
        {ar ? 'إعادة ضبط' : 'Reset'}
      </ProviderButton>
    </ProviderCard>
  );
}
