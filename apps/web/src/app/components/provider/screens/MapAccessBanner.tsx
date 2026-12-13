import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Clock3, Layers, LockKeyhole } from 'lucide-react';
import type { ProviderMapAccess } from '@homeservicemarketplace/contracts';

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
      ? 'أكمل أحد أعمالك لتستقبل طلبات جديدة'
      : 'Finish a job to receive more requests';
  return (
    <aside
      dir={ar ? 'rtl' : 'ltr'}
      aria-label={ar ? 'حدود الباقة' : 'Plan limits'}
      className="flex items-center gap-2 rounded-2xl bg-slate-950/90 px-3 py-2 text-xs leading-relaxed text-white shadow-lg backdrop-blur-md"
    >
      <Icon
        aria-hidden="true"
        size={17}
        className={canStart ? 'shrink-0 text-sky-300' : 'shrink-0 text-amber-300'}
      />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap gap-x-3 font-semibold">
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
          {radiusKm != null && (
            <span>
              {radiusKm} {ar ? 'كم' : 'km'}
            </span>
          )}
        </p>
        {!canStart && (
          <p role="status" className="text-amber-200">
            {busy}
          </p>
        )}
        {(canStart || canQueue) && mapDelayMinutes > 0 && (
          <p className="text-slate-200">
            {nextVisibleAt ? (
              <Countdown key={nextVisibleAt} at={nextVisibleAt} ar={ar} refresh={refresh} />
            ) : ar ? (
              `تظهر طلبات الخريطة بعد ${mapDelayMinutes} دقيقة`
            ) : (
              `Map requests appear after ${mapDelayMinutes} min`
            )}
          </p>
        )}
      </div>
      <Link
        to="/provider/annual-plans"
        className="inline-flex min-h-11 shrink-0 items-center rounded-xl px-2 font-semibold text-sky-200 underline underline-offset-4 focus-visible:outline"
      >
        {ar ? 'باقتي' : 'My plan'}
      </Link>
    </aside>
  );
}
