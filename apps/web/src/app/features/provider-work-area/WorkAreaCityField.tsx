import { useId } from 'react';
import type { ProviderWorkAreaCity } from '@homeservicemarketplace/contracts';

const CITY_COPY = {
  en: {
    choose: 'Choose a city',
    chooseCountry: 'Choose the country first.',
    loading: 'Loading cities…',
    unavailable: 'Cities for this country are unavailable. Retry before choosing your work area.',
    retry: 'Retry cities',
    invalidSaved: 'Choose a city in this country to confirm your work area.',
  },
  ar: {
    choose: 'اختر المدينة',
    chooseCountry: 'اختر الدولة أولاً.',
    loading: 'جارٍ تحميل المدن…',
    unavailable: 'مدن هذه الدولة غير متاحة حالياً. أعد المحاولة قبل اختيار منطقة العمل.',
    retry: 'إعادة تحميل المدن',
    invalidSaved: 'اختر مدينة ضمن هذه الدولة لتأكيد منطقة العمل.',
  },
};

export function WorkAreaCityField({
  lang,
  label,
  hint,
  cities,
  countryCode,
  selectedId,
  savedName,
  loading,
  unavailable,
  disabled,
  onChange,
  onRetry,
  className,
  testId,
}: {
  lang: 'en' | 'ar';
  label: string;
  hint?: string;
  cities: readonly ProviderWorkAreaCity[];
  countryCode: string | null;
  selectedId: string | null;
  savedName?: string | null;
  loading: boolean;
  unavailable: boolean;
  disabled: boolean;
  onChange: (city: ProviderWorkAreaCity | null) => void;
  onRetry: () => void;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  const copy = CITY_COPY[lang];
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-slate-500 dark:text-slate-400">
          {hint}
        </p>
      )}
      <select
        id={id}
        data-testid={testId}
        data-review-field="serviceAreaCity"
        value={selectedId ?? ''}
        required
        disabled={disabled || !countryCode || loading || unavailable}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={
          className ??
          'min-h-12 w-full rounded-pv-control border border-pv-border-strong bg-pv-surface px-3 py-3 text-pv-input text-pv-text disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent'
        }
        onChange={(event) => {
          if (!event.target.value && !disabled && !unavailable) {
            onChange(null);
            return;
          }
          const city = cities.find((candidate) => candidate.id === event.target.value);
          if (city && !disabled && !unavailable) onChange(city);
        }}
      >
        <option value="">{copy.choose}</option>
        {cities.map((city) => (
          <option key={city.id} value={city.id}>
            {lang === 'ar' ? city.nameAr || city.nameEn : city.nameEn}
          </option>
        ))}
      </select>
      {!countryCode ? (
        <p className="text-sm">{copy.chooseCountry}</p>
      ) : loading ? (
        <p role="status" className="text-sm">
          {copy.loading}
        </p>
      ) : unavailable ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{copy.unavailable}</p>
          <button type="button" className="min-h-11 rounded-xl border px-3" onClick={onRetry}>
            {copy.retry}
          </button>
        </div>
      ) : savedName && !selectedId ? (
        <p role="status" className="text-sm">
          {copy.invalidSaved}
        </p>
      ) : null}
    </div>
  );
}
