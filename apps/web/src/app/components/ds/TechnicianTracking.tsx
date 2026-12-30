import { lazy, useEffect, useState } from 'react';
import { Navigation, Square } from 'lucide-react';
import type {
  BookingStatus,
  CashExecution,
  TechnicianLocation,
} from '@homeservicemarketplace/contracts';
import { observePosition, sharePosition } from '../../../lib/technician-location';
import { AsyncBoundary } from '../../AsyncBoundary';

const MapView = lazy(() =>
  import('./LocationMap').then(({ LocationMap }) => ({ default: LocationMap })),
);

type Props = {
  booking: { id: string; status: BookingStatus; execution?: CashExecution };
  viewer: 'provider' | 'seeker';
  lang: 'en' | 'ar';
};

const copy = {
  ar: {
    title: 'الموقع المباشر',
    consent:
      'شارك موقعك مع عميل هذا الحجز أثناء الطريق. تتوقف المشاركة عند مغادرة الشاشة أو بدء العمل. يختفي آخر موقع خلال ٤٥ ثانية إذا انقطع الاتصال.',
    privacy: 'يمكنك متابعة المهني على الخريطة إذا اختار مشاركة موقعه معك.',
    sharing: 'تشارك موقعك الآن مع عميل هذا الحجز.',
    waiting: 'بانتظار مشاركة المهني لموقعه…',
    loading: 'جارٍ تحديد الموقع…',
    share: 'مشاركة موقعي مع العميل',
    track: 'متابعة موقع المهني',
    stop: 'إيقاف المشاركة',
    hide: 'إغلاق الخريطة',
    failed: 'توقفت المتابعة. تحقّق من الاتصال وحالة الحجز.',
    denied: 'توقفت المشاركة. تحقّق من إذن الموقع والاتصال وحالة الحجز.',
    map: 'موقع المهني المباشر',
    accuracy: 'دقة الموقع',
    meters: 'م',
    updated: 'آخر تحديث',
  },
  en: {
    title: 'Live location',
    consent:
      'Share your location with this customer on the way. Sharing stops when you leave this screen or start work. If disconnected, your last pin expires within 45 seconds.',
    privacy: 'Follow your technician on the map if they choose to share their location.',
    sharing: 'Sharing your live location with this customer.',
    waiting: 'Waiting for the technician to share their location…',
    loading: 'Locating…',
    share: 'Share my location with customer',
    track: 'Track technician',
    stop: 'Stop sharing',
    hide: 'Close map',
    failed: 'Tracking stopped. Check your connection and booking status.',
    denied: 'Sharing stopped. Check location permission, connectivity and booking status.',
    map: 'Live technician location',
    accuracy: 'Accuracy',
    meters: 'm',
    updated: 'Updated',
  },
};

type State =
  | { status: 'idle' | 'waiting' | 'shared' | 'failed' }
  | { status: 'viewing'; point: NonNullable<TechnicianLocation['point']> };

export function TechnicianTracking({ booking, viewer, lang }: Props) {
  if (booking.status !== 'SCHEDULED' || booking.execution?.state === 'queued') return null;
  // Never carry consent, a sensor watch, or even one frame of an old map
  // across a booking/participant change.
  return <TrackingCard key={viewer + booking.id} id={booking.id} viewer={viewer} lang={lang} />;
}

function TrackingCard({ id, viewer, lang }: Omit<Props, 'booking'> & { id: string }) {
  const c = copy[lang];
  const provider = viewer === 'provider';
  const [state, setState] = useState<State>({ status: 'idle' });
  const active = state.status !== 'idle' && state.status !== 'failed';
  const point = state.status === 'viewing' ? state.point : null;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    const stop = (status: 'failed' | 'idle') => {
      if (signal.aborted) return;
      controller.abort();
      setState({ status });
    };
    const fail = () => stop('failed');
    const leave = () => stop('idle');
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) leave();
      },
      { signal },
    );
    window.addEventListener('pagehide', leave, { signal });
    window.addEventListener('offline', fail, { signal });
    if (provider) {
      sharePosition(id, { signal, fail, shared: () => setState({ status: 'shared' }) });
    } else {
      observePosition(id, {
        signal,
        fail,
        show: (next) => setState(next ? { status: 'viewing', point: next } : { status: 'waiting' }),
      });
    }
    return () => controller.abort();
  }, [active, id, provider]);

  const message = {
    idle: provider ? c.consent : c.privacy,
    waiting: provider ? c.loading : c.waiting,
    shared: c.sharing,
    failed: provider ? c.denied : c.failed,
    viewing: c.map,
  }[state.status];

  return (
    <section
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="isolate grid min-w-0 gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-start text-slate-900"
    >
      <div className="flex items-center gap-2 text-sm font-bold">
        <Navigation
          aria-hidden="true"
          size={18}
          className={provider ? 'text-indigo-700' : 'text-orange-700'}
        />
        {c.title}
      </div>
      <p role="status" className="text-sm leading-6 text-slate-600">
        {message}
      </p>
      {point && (
        <>
          <AsyncBoundary loading={<p>{c.loading}</p>} error={<p role="alert">{c.failed}</p>}>
            <MapView lat={point.lat} lng={point.lng} ariaLabel={c.map} />
          </AsyncBoundary>
          <div className="flex flex-wrap justify-between gap-2 text-xs tabular-nums text-slate-600">
            <span>
              {c.updated}{' '}
              <time dateTime={point.updatedAt}>
                {new Date(point.updatedAt).toLocaleTimeString(lang)}
              </time>
            </span>
            <span>
              {c.accuracy}{' '}
              <bdi>
                ±{Math.ceil(point.accuracyMeters)} {c.meters}
              </bdi>
            </span>
          </div>
        </>
      )}
      <button
        type="button"
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${active ? 'bg-slate-100 text-slate-900' : provider ? 'bg-indigo-700 text-white' : 'bg-orange-100 text-orange-950'}`}
        onClick={() => setState({ status: active ? 'idle' : 'waiting' })}
      >
        {active && <Square size={14} aria-hidden="true" />}
        {provider ? (active ? c.stop : c.share) : active ? c.hide : c.track}
      </button>
    </section>
  );
}
