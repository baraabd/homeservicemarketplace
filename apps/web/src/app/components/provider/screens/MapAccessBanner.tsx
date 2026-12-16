import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, Clock3, Layers, LockKeyhole } from 'lucide-react';
import type { ProviderMapAccess } from '@homeservicemarketplace/contracts';
import { bookingPath } from '../bookings/booking-scope';

function Countdown({ at, ar, refresh }: { at: string; ar: boolean; refresh: () => void }) {
  const end = Date.parse(at);
  const [seconds, setSeconds] = useState(() => Math.ceil((end - Date.now()) / 1000));
  useEffect(() => {
    if (!Number.isFinite(end)) return;
    const interval = window.setInterval(() => {
      const remaining = Math.ceil((end - Date.now()) / 1000);
      setSeconds(remaining);
      if (remaining <= 0) {
        window.clearInterval(interval);
        refresh();
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [end, refresh]);

  if (!(seconds > 0)) return null;
  return (
    <span>
      {ar ? 'الطلب التالي خلال ' : 'Next request in '}
      <time dateTime={at} dir="ltr" className="font-bold tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </time>
    </span>
  );
}

interface Props {
  access: ProviderMapAccess;
  ar: boolean;
  refresh: () => void;
}

/** Never reveal waiting request details or enable work locally. When the
 * clock reaches zero only a fresh server response can reveal the request. */
export function MapAccessBanner({ access, ar, refresh }: Props) {
  const {
    plan,
    activeJobs,
    maxConcurrentActiveJobs,
    canStart,
    canQueue,
    mapDelayMinutes,
    queuedJobs,
    maxScheduledJobs,
    radiusKm,
    nextVisibleAt,
    directBookingEnabled,
  } = access;
  const planName = ar ? plan?.nameAr : plan?.nameEn;
  const planRadius = plan?.maxRadiusKm;
  const limitedByArea = radiusKm != null && planRadius != null && radiusKm < planRadius;
  const Icon = !canStart ? LockKeyhole : mapDelayMinutes ? Clock3 : Layers;
  const busy = canQueue
    ? directBookingEnabled
      ? ar
        ? 'متاح للطلبات المجدولة والمباشرة فقط'
        : 'Scheduled and direct requests only'
      : ar
        ? 'متاح للطلبات المجدولة فقط'
        : 'Scheduled requests only'
    : ar
      ? 'بلغت حدّ الأعمال المتزامنة في باقتك'
      : 'You’ve reached your plan’s active job limit';
  const openLabel = ar ? 'عرض أعمالي النشطة' : 'View active jobs';
  const details = (
    <>
      <Icon
        aria-hidden="true"
        size={17}
        className={canStart ? 'shrink-0 text-pv-accent' : 'shrink-0 text-pv-blocked'}
      />
      <div className="min-w-0 flex-1">
        {planName && (
          <p className="truncate font-bold text-pv-accent" title={planName}>
            <bdi>{planName}</bdi>
          </p>
        )}
        <p className="flex flex-wrap gap-x-3 font-semibold tabular-nums">
          <span>
            {ar ? 'أعمال نشطة' : 'Active jobs'}{' '}
            <bdi dir="ltr">
              {activeJobs}/{maxConcurrentActiveJobs}
            </bdi>
          </span>
          {maxScheduledJobs > 0 && (
            <span>
              {ar ? 'انتظار' : 'Queued'}{' '}
              <bdi dir="ltr">
                {queuedJobs}/{maxScheduledJobs}
              </bdi>
            </span>
          )}
          {radiusKm != null && !limitedByArea && (
            <span>
              {radiusKm} {ar ? 'كم' : 'km'}
            </span>
          )}
        </p>
        {limitedByArea && (
          <p className="text-pv-muted">
            {ar
              ? `النطاق المعتمد ${radiusKm} كم · حدّ الباقة ${planRadius} كم`
              : `Approved area ${radiusKm} km · Plan limit ${planRadius} km`}
          </p>
        )}
        {!canStart && (
          <p role="status" className="text-pv-blocked">
            {activeJobs < maxConcurrentActiveJobs && queuedJobs > 0 && (
              <>{ar ? 'الأولوية للأعمال المنتظرة' : 'Queued jobs have priority'} · </>
            )}
            {busy}
          </p>
        )}
        {(canStart || canQueue) && mapDelayMinutes > 0 && (
          <p className="text-pv-muted">
            {nextVisibleAt ? (
              <Countdown key={nextVisibleAt} at={nextVisibleAt} ar={ar} refresh={refresh} />
            ) : ar ? (
              `تظهر طلبات الخريطة بعد ${mapDelayMinutes} دقيقة`
            ) : (
              `Map requests appear after ${mapDelayMinutes} min`
            )}
          </p>
        )}
        {activeJobs > 0 && (
          <span className="inline-flex items-center gap-1 font-bold text-pv-accent group-hover:underline">
            {openLabel}
            <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
          </span>
        )}
      </div>
    </>
  );
  const bodyClass = 'flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl py-2 ps-3';
  return (
    <aside
      dir={ar ? 'rtl' : 'ltr'}
      aria-label={ar ? 'حدود الباقة' : 'Plan limits'}
      className={`flex items-center gap-2 rounded-2xl border pe-1 text-pv-label leading-relaxed text-pv-text shadow-sm ${
        canStart ? 'border-pv-border bg-pv-surface' : 'border-pv-blocked-border bg-pv-blocked-bg'
      }`}
    >
      {activeJobs > 0 ? (
        <Link
          to={bookingPath('active')}
          className={`group ${bodyClass} focus-visible:outline focus-visible:outline-2 focus-visible:outline-pv-accent`}
        >
          {details}
        </Link>
      ) : (
        <div className={bodyClass}>{details}</div>
      )}
      <Link
        to="/provider/annual-plans"
        className="inline-flex min-h-11 shrink-0 items-center rounded-xl px-2 font-semibold text-pv-accent underline underline-offset-4 hover:bg-pv-surface focus-visible:outline"
      >
        {ar ? 'باقتي' : 'My plan'}
      </Link>
    </aside>
  );
}
