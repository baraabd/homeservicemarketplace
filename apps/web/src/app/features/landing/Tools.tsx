import { useState } from 'react';
import { normalizeDecimalDigits } from '../../../lib/normalize-decimal-digits';
import { useLang } from '../../i18n/LanguageContext';
import TileCalculator from '../provider-tools/TileCalculator';

function readAmount(input: string) {
  const value = normalizeDecimalDigits(input.trim()).replace(/[٫,]/u, '.');
  return /^\d{1,9}(?:\.\d{1,2})?$/u.test(value) ? Number(value) : NaN;
}

function Worksheet({ paint }: { paint: boolean }) {
  const ar = useLang().lang === 'ar';
  const [values, setValues] = useState(['', '', '']);
  const labels = paint
    ? ar
      ? ['المساحة بالمتر المربع', 'عدد الطبقات', 'تغطية اللتر بالمتر المربع']
      : ['Area (m²)', 'Coats', 'Coverage (m²/L)']
    : ar
      ? ['قيمة العرض الإجمالية', 'تكلفة المواد والنقل', 'تكاليف أخرى']
      : ['Total quote', 'Materials and travel', 'Other costs'];
  const [a, b, c] = values.map(readAmount);
  const valid =
    [a, b, c].every(Number.isFinite) &&
    (!paint || (a > 0 && b > 0 && Number.isInteger(b) && c > 0));
  const result = paint
    ? Math.ceil((a * b) / c - 1e-10)
    : (Math.round(a * 100) - Math.round(b * 100) - Math.round(c * 100)) / 100;
  return (
    <>
      <p>
        {paint
          ? ar
            ? 'استخدم معدل التغطية على عبوة الدهان.'
            : 'Use the coverage printed on the paint can.'
          : ar
            ? 'أدخل المبالغ بالليرة السورية واكتب صفرًا للتكاليف غير الموجودة.'
            : 'Enter all amounts in Syrian pounds (SYP). Enter zero for costs that do not apply.'}
      </p>
      <div className="bm-fields">
        {labels.map((label, i) => (
          <label key={label}>
            {label}
            {!paint && (ar ? ' (ل.س)' : ' (SYP)')}
            <input
              inputMode="decimal"
              dir="ltr"
              maxLength={12}
              value={values[i]}
              onChange={(e) =>
                setValues(values.map((v, index) => (index === i ? e.target.value : v)))
              }
            />
          </label>
        ))}
      </div>
      <output>
        {valid ? (
          <>
            {paint
              ? ar
                ? 'كمية الدهان باللتر'
                : 'Litres of paint'
              : ar
                ? 'الصافي التقديري'
                : 'Estimated net amount'}{' '}
            <bdi>{result.toLocaleString('en-US')}</bdi>
            {!paint && (ar ? ' ليرة سورية' : ' SYP')}
          </>
        ) : values.every(Boolean) ? (
          ar ? (
            'راجع القيم المدخلة.'
          ) : (
            'Check your inputs.'
          )
        ) : null}
      </output>
    </>
  );
}

export default function Tools() {
  const ar = useLang().lang === 'ar';
  const [tool, setTool] = useState(0);
  return (
    <div className="bm-sheet">
      <div className="bm-tabs">
        {(ar ? ['البلاط', 'الدهان', 'صافي العرض'] : ['Tiles', 'Paint', 'Quote margin']).map(
          (name, i) => (
            <button type="button" key={name} aria-pressed={tool === i} onClick={() => setTool(i)}>
              {name}
            </button>
          ),
        )}
      </div>
      {tool === 0 ? <TileCalculator /> : <Worksheet key={tool} paint={tool === 1} />}
      <small>
        {ar
          ? 'النتائج تقديرية وتبقى في الحاسبة.'
          : 'Estimates stay in the calculator and are never submitted.'}
      </small>
    </div>
  );
}
