import { markerArtwork } from '../home/service-artwork';
import { useEffect, useMemo, useRef, useState } from 'react';
import { divIcon, DomEvent, latLngBounds, point, type LatLngBounds } from 'leaflet';
import { Plus, Minus } from 'lucide-react';
import { Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import type { ServiceRequest } from '../../context/EcosystemContext';
import {
  clusterJobs,
  JOB_GROUP_SIZE,
  JOB_PIN_SIZE,
  separateJobMarkers,
  mapGroupingKm,
  type JobCluster,
  type JobPoint,
} from '../../../lib/provider/job-clusters';
import { RequestDistance } from './RequestDistance';

type LocatedJob = ServiceRequest & JobPoint;
type Lang = 'ar' | 'en';
type OpenJob = (job: ServiceRequest) => void;

export const DEFAULT_MAP_ZOOM = 12;
const OVERVIEW_MAX = 14;
export const MAX_JOB_MAP_ZOOM = 19;
const TOP_PADDING: [number, number] = [72, 136];
const BOTTOM_PADDING: [number, number] = [72, 96];

function preventMapClicks(node: HTMLDivElement | null) {
  if (node) DomEvent.disableClickPropagation(node);
}

function jobBounds(jobs: LocatedJob[]) {
  return latLngBounds(jobs.map((job) => [job.lat, job.lng] as [number, number]));
}

// A native button also supports Enter and Space. Leaflet handles its bubbled
// click. textContent keeps both user text and category labels out of HTML.
function markerIcon(label: string, text: string, isGroup: boolean, tone = 'bg-blue-700') {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.className = `grid h-full w-full cursor-pointer place-items-center border-2 border-white text-lg font-bold tabular-nums text-white shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-900 ${isGroup ? 'rounded-full bg-blue-700 ring-4 ring-blue-500/25' : 'rounded-2xl ' + tone}`;
  if (isGroup) button.textContent = text;
  else button.append(markerArtwork(text));
  const size = isGroup ? JOB_GROUP_SIZE : JOB_PIN_SIZE;
  if (isGroup && text.length > 3) button.style.fontSize = text.length > 4 ? '0.75rem' : '0.875rem';
  return divIcon({
    className: isGroup ? 'job-cluster-icon' : 'job-pin-icon',
    html: button,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function JobMarker({
  job,
  lang,
  bidLabel,
  onOpen,
}: {
  job: LocatedJob;
  lang: Lang;
  bidLabel: string;
  onOpen: OpenJob;
}) {
  const ar = lang === 'ar';
  const name = ar ? job.serviceAr : job.service;
  const privateLabel = ar ? 'طلب خاص' : 'Private request';
  const pinLabel = job.isDirectBooking ? name + ' · ' + privateLabel : name;
  const count = job.bidsCount ?? job.bids.length;
  const tone = count ? 'bg-amber-600' : job.urgency === 'urgent' ? 'bg-red-600' : 'bg-blue-600';
  const icon = useMemo(
    () => markerIcon(pinLabel, job.categorySlug ?? '', false, tone),
    [pinLabel, job.categorySlug, tone],
  );
  return (
    <Marker position={[job.lat, job.lng]} keyboard={false} icon={icon}>
      <Popup
        autoPanPaddingTopLeft={[16, TOP_PADDING[1]]}
        autoPanPaddingBottomRight={[16, BOTTOM_PADDING[1]]}
      >
        <div
          dir={ar ? 'rtl' : 'ltr'}
          className="w-48 rounded-xl bg-white p-2 text-start text-slate-900 dark:bg-slate-800 dark:text-white"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
            <strong className="min-w-0 text-sm wrap-anywhere">{name}</strong>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {count
                ? ar
                  ? `العروض: ${count}`
                  : `${count} bids`
                : ar
                  ? 'بانتظار العروض'
                  : 'Awaiting bids'}
            </span>
          </div>
          {job.isDirectBooking && (
            <p className="mb-2 rounded-lg bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">
              {privateLabel}
            </p>
          )}
          <RequestDistance
            distanceKm={job.distanceKm}
            estimatedDistanceKm={job.estimatedDistanceKm}
            lang={lang}
          />
          <button
            type="button"
            onClick={() => onOpen(job)}
            className="mt-3 min-h-11 w-full rounded-xl bg-blue-700 px-3 text-sm font-bold text-white"
          >
            {bidLabel}
          </button>
        </div>
      </Popup>
    </Marker>
  );
}

function GroupMarker({
  group,
  lang,
  onChoose,
}: {
  group: JobCluster<LocatedJob>;
  lang: Lang;
  onChoose: (ids: Set<string>) => void;
}) {
  const map = useMap();
  const { jobs, position } = group;
  const count = jobs.length;
  const label =
    lang === 'ar' ? `عرض طلبات هذه المنطقة وعددها ${count}` : `Show ${count} requests in this area`;
  const icon = useMemo(() => markerIcon(label, String(count), true), [label, count]);

  function expand() {
    const bounds = jobBounds(jobs);
    const target = map.getBoundsZoom(
      bounds,
      false,
      point(TOP_PADDING[0] + BOTTOM_PADDING[0], TOP_PADDING[1] + BOTTOM_PADDING[1]),
    );
    const zoom = Math.min(MAX_JOB_MAP_ZOOM, Math.max(map.getZoom() + 1, target));
    const coincident = bounds.getNorthEast().equals(bounds.getSouthWest());
    const choose = coincident || map.getZoom() >= MAX_JOB_MAP_ZOOM;
    map.setView(bounds.getCenter(), zoom, { animate: false });
    // Exact duplicates cannot be separated by any zoom. Keep their genuine
    // coordinates and expose every request via the regular, scrollable sheet.
    if (choose) onChoose(new Set(jobs.map((job) => job.id)));
  }

  return (
    <Marker position={position} keyboard={false} icon={icon} eventHandlers={{ click: expand }} />
  );
}

export function JobMapLayer({
  jobs,
  center,
  lang,
  bidLabel,
  radiusKm,
  reset,
  onOpen,
  onChoose,
}: {
  jobs: LocatedJob[];
  center: [number, number];
  lang: Lang;
  bidLabel: string;
  radiusKm: number;
  reset: string;
  onOpen: OpenJob;
  onChoose: (ids: Set<string>) => void;
}) {
  const map = useMap();
  const fitting = useRef(false);
  const exploring = useRef(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const [view, setView] = useState<{ zoom: number; overview: number; bounds?: LatLngBounds }>({
    zoom: DEFAULT_MAP_ZOOM,
    overview: DEFAULT_MAP_ZOOM,
  });
  useMapEvents({
    dragstart: () => {
      exploring.current = true;
    },
    zoomstart: () => {
      if (!fitting.current) exploring.current = true;
    },
    popupopen: () => setPopupOpen(true),
    popupclose: () => setPopupOpen(false),
    moveend: () => {
      const zoom = map.getZoom();
      const bounds = map.getBounds().pad(0.15);
      const isOverview = fitting.current;
      setView((previous) => ({ zoom, bounds, overview: isOverview ? zoom : previous.overview }));
    },
  });
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  // New arrivals must not pull the map out from under a user exploring
  // another district. A deliberate fit, filter, page or area change resets it.
  useEffect(() => {
    exploring.current = false;
  }, [reset, radiusKm]);
  const key = useMemo(() => jobs.map((job) => `${job.lat},${job.lng}`).join('|'), [jobs]);
  useEffect(() => {
    if (exploring.current) return;
    // Non-animated Leaflet fits emit moveend synchronously. Capture their
    // zoom as the baseline for this provider, filter and loaded page set.
    fitting.current = true;
    if (jobs.length === 0) map.setView(center, DEFAULT_MAP_ZOOM, { animate: false });
    else
      map.fitBounds(jobBounds(jobs), {
        paddingTopLeft: TOP_PADDING,
        paddingBottomRight: BOTTOM_PADDING,
        maxZoom: OVERVIEW_MAX,
        animate: false,
      });
    fitting.current = false;
    // key represents coordinates only, excluding new object identities on refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, center[0], center[1], reset, radiusKm]);

  const radius = mapGroupingKm(radiusKm, view.zoom, view.overview, center[0]);
  const geographic = useMemo(() => clusterJobs(jobs, radius), [jobs, radius]);
  const ready = Boolean(view.bounds);
  const groups = useMemo(
    () =>
      ready
        ? separateJobMarkers(geographic, (position) => map.project(position, view.zoom))
        : geographic,
    [geographic, map, ready, view.zoom],
  );
  return (
    <>
      <div
        className={`absolute end-4 top-[124px] z-[800] grid divide-y divide-pv-border overflow-hidden rounded-2xl bg-pv-surface text-pv-text shadow-md [@media(max-height:500px)]:hidden ${popupOpen ? 'max-[399px]:hidden' : ''}`}
        ref={preventMapClicks}
      >
        <button
          type="button"
          className="grid size-11 place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2"
          onClick={() => map.zoomIn(1, { animate: false })}
          aria-label={lang === 'ar' ? 'تكبير الخريطة' : 'Zoom in'}
        >
          <Plus aria-hidden="true" size={18} />
        </button>
        <button
          type="button"
          className="grid size-11 place-items-center focus-visible:outline-2 focus-visible:-outline-offset-2"
          onClick={() => map.zoomOut(1, { animate: false })}
          aria-label={lang === 'ar' ? 'تصغير الخريطة' : 'Zoom out'}
        >
          <Minus aria-hidden="true" size={18} />
        </button>
      </div>
      {groups.map((group) => {
        if (view.bounds && !view.bounds.contains(group.position)) return null;
        const first = group.jobs[0];
        return group.jobs.length === 1 ? (
          <JobMarker key={first.id} job={first} lang={lang} bidLabel={bidLabel} onOpen={onOpen} />
        ) : (
          <GroupMarker key={first.id} group={group} lang={lang} onChoose={onChoose} />
        );
      })}
    </>
  );
}
