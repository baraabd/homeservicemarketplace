import { useId } from 'react';
import { Layers } from 'lucide-react';
import {
  JOB_CLUSTER_RADII_KM,
  useJobClusterRadius,
} from '../../hooks/provider/useJobClusterRadius';
import { useLang } from '../../i18n/LanguageContext';

type Props = ReturnType<typeof useJobClusterRadius> & { compact?: boolean };

export function JobClusterRadiusSelect({ radiusKm, setRadiusKm, disabled, compact }: Props) {
  const { lang, dir } = useLang();
  const hintId = useId();
  const ar = lang === 'ar';
  const label = ar ? 'مسافة تجميع الطلبات' : 'Request grouping distance';
  const hint = ar
    ? 'تظهر الطلبات المتقاربة تحت رقم واحد. اضغط عليه لتكبير الخريطة. يقتصر اختيارك على هذا المتصفح ولا يغيّر نطاق عملك.'
    : 'Nearby requests share a marker. Select its number to zoom in. This setting applies only to this browser and leaves your work area unchanged.';

  return (
    <div dir={dir} className={compact ? 'w-fit' : 'px-4 py-3.5'}>
      <label
        className={
          compact
            ? 'flex min-h-11 items-center gap-1.5 overflow-hidden rounded-2xl border border-pv-border bg-pv-surface ps-3 pe-2 text-sm font-semibold text-pv-text shadow-md focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-pv-accent'
            : 'flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-pv-text'
        }
      >
        <span className="inline-flex items-center gap-1.5">
          <Layers
            aria-hidden="true"
            size={16}
            className={compact ? 'text-pv-accent max-[359px]:hidden' : 'text-pv-accent'}
          />
          {compact ? (ar ? 'تجميع' : 'Group') : label}
        </span>
        <select
          aria-label={label}
          aria-describedby={hintId}
          disabled={disabled}
          value={radiusKm}
          onChange={(event) => setRadiusKm(Number(event.currentTarget.value))}
          className={`min-h-11 cursor-pointer bg-pv-surface text-base font-semibold text-pv-text disabled:cursor-default disabled:opacity-60 ${compact ? 'focus:outline-none' : 'rounded-xl border border-pv-border-strong px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pv-accent'}`}
        >
          {JOB_CLUSTER_RADII_KM.map((km) => (
            <option value={km} key={km}>
              {km < 1 ? `${km * 1000} ${ar ? 'م' : 'm'}` : `${km} ${ar ? 'كم' : 'km'}`}
            </option>
          ))}
        </select>
      </label>
      <p
        id={hintId}
        className={compact ? 'sr-only' : 'mt-1.5 max-w-prose text-sm leading-6 text-pv-muted'}
      >
        {hint}
      </p>
    </div>
  );
}

export function JobClusterSettings({ providerId }: { providerId: string }) {
  const preference = useJobClusterRadius(providerId);
  return <JobClusterRadiusSelect {...preference} />;
}
