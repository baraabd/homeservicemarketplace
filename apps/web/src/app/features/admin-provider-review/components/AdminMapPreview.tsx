import { lazy, useId, useState } from 'react';
import { MapPin } from 'lucide-react';
import { hasMapPoint } from '../../../../lib/provider/job-clusters';
import { AsyncBoundary } from '../../../AsyncBoundary';
import type { ReviewLanguage } from '../copy';

const LocationMap = lazy(() =>
  import('../../../components/ds/LocationMap').then((module) => ({ default: module.LocationMap })),
);

type Props = {
  lang: ReviewLanguage;
  title: string;
  lat: number;
  lng: number;
};

// Keep private pins and tile requests out of collapsed queue rows. A refreshed
// location requires a new opt-in, even when the surrounding card is reused.
export function AdminMapPreview(props: Props) {
  if (!hasMapPoint(props)) return null;
  return <MapDisclosure key={`${props.lat},${props.lng}`} {...props} />;
}

function MapDisclosure({ lang, title, lat, lng }: Props) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const ar = lang === 'ar';
  const action = ar ? (open ? 'إخفاء الخريطة' : 'عرض الخريطة') : open ? 'Hide map' : 'Show map';
  const label = ar ? `خريطة ${title}` : `${title} map`;

  return (
    <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 whitespace-normal">
      <button
        type="button"
        className="ar-button inline-flex items-center justify-center"
        aria-label={`${action} — ${title}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <MapPin size={16} aria-hidden />
        {action}
      </button>
      <div id={panelId} hidden={!open} className="isolate min-w-0">
        {open && (
          <AsyncBoundary
            loading={<p role="status">{ar ? 'جارٍ تحميل الخريطة…' : 'Loading map…'}</p>}
            error={<p role="alert">{ar ? 'تعذر تحميل الخريطة.' : 'Could not load the map.'}</p>}
          >
            <LocationMap lat={lat} lng={lng} ariaLabel={label} />
          </AsyncBoundary>
        )}
      </div>
    </div>
  );
}
