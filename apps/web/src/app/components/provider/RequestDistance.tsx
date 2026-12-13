import { Ruler } from 'lucide-react';

interface RequestDistanceProps {
  lang: 'ar' | 'en';
  distanceKm?: number | null;
  estimatedDistanceKm?: number | null;
  className?: string;
}

function isDistance(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Never relabel a city estimate as distance from the provider's work pin. */
export function RequestDistance({
  lang,
  distanceKm,
  estimatedDistanceKm,
  className = '',
}: RequestDistanceProps) {
  const ar = lang === 'ar';
  const fromPin = isDistance(distanceKm);
  const km = fromPin ? distanceKm : estimatedDistanceKm;
  if (!isDistance(km)) {
    return (
      <span className={`text-xs font-medium text-slate-600 dark:text-slate-300 ${className}`}>
        {ar ? 'المسافة غير متاحة' : 'Distance unavailable'}
      </span>
    );
  }

  const metres = km > 0 && km < 1;
  const amount = metres ? Math.round(km * 1000) : Number(km.toFixed(1));
  const unit = metres ? (ar ? 'م' : 'm') : ar ? 'كم' : 'km';
  const label = fromPin
    ? ar
      ? 'خطًا مستقيمًا من موقع عملك'
      : 'Straight line from your work pin'
    : ar
      ? 'تقديريًا من وسط مدينة العمل'
      : 'Estimated from the work city centre';

  return (
    <span
      dir={ar ? 'rtl' : 'ltr'}
      className={`inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5 ${className}`}
    >
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-blue-50 px-1.5 font-bold tabular-nums text-blue-800 dark:bg-blue-950 dark:text-blue-200">
        <Ruler size={14} aria-hidden="true" />
        <bdi dir={ar ? 'rtl' : 'ltr'}>
          {amount} {unit}
        </bdi>
      </span>
      <span className="font-medium text-slate-600 dark:text-slate-300">{label}</span>
    </span>
  );
}
