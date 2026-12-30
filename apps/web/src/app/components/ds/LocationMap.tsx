import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Icon, type DivIcon, type Marker as LeafletMarker } from 'leaflet';
import { Marker, useMap } from 'react-leaflet';
import { MapPin } from 'lucide-react';

import { StreetMap } from './StreetMap';

// The default marker icon URLs that Leaflet bakes into its bundled CSS resolve
// against the page origin (e.g. `/images/marker-icon.png`), which breaks under
// every modern bundler — the assets live inside the leaflet package, not at
// the web root. The standard fix is to import the three images through Vite's
// asset pipeline, then merge them into the Default-Icon options. Done once at
// module scope so the cost is paid only on first import.
// Keep these as image assets instead of embedding their bytes in JavaScript.
// Custom divIcon maps (including the request wizard) never request them; the
// default-marker address editor fetches the same PNGs when it displays a pin.
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png?no-inline';
import iconUrl from 'leaflet/dist/images/marker-icon.png?no-inline';
import shadowUrl from 'leaflet/dist/images/marker-shadow.png?no-inline';

// `_getIconUrl` is the internal hook Leaflet uses to compute the URL — once
// removed, `mergeOptions` becomes the source of truth and our Vite-resolved
// URLs win. Cast through `unknown` because Leaflet's typings don't expose the
// private method, but it's part of the de-facto Leaflet+Vite recipe.
delete (Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
Icon.Default.mergeOptions({ iconRetinaUrl, iconUrl, shadowUrl });

const MAP_HEIGHT = 200;
const DEFAULT_ZOOM = 15;

const containerStyle: React.CSSProperties = {
  width: '100%',
  height: `${MAP_HEIGHT}px`,
  borderRadius: '1rem',
  overflow: 'hidden',
};

export interface LocationMapProps {
  lat: number | null;
  lng: number | null;
  /** Fired when the user drops the marker at a new position. */
  onCoordsChange?: (next: { lat: number; lng: number }) => void;
  /** Aria label for the map region; falls back to a generic English copy. */
  ariaLabel?: string;
  /** Copy shown in the no-location placeholder. */
  placeholderLabel?: string;
  /**
   * When set, the map renders at this center even before the user has
   * captured a location — the placeholder is suppressed. The marker
   * is also placed at this center, so dragging it captures coords for
   * the parent. Use case: the JobWizardModal location step always
   * shows a map (no placeholder) so the user can manually drop a pin
   * even when geolocation is denied or unavailable.
   */
  centerFallback?: [number, number];
  /**
   * Optional Leaflet icon override. When omitted the marker uses
   * Leaflet's default icon (whose URLs are fixed up at module scope —
   * see L.Icon.Default.mergeOptions above). Pass a custom L.divIcon
   * to render category-specific pins (e.g. an emoji that matches the
   * requested service slug).
   */
  icon?: Icon | DivIcon;
  /** Map height override (px). Defaults to 200. */
  height?: number;
  /** Increment after an explicit location capture to recenter even when GPS
   * returns the same coordinates after the user has panned the map. */
  centerRequestId?: number;
}

// ─── Resize fix ──────────────────────────────────────────────────────────────
//
// Leaflet computes its viewport size from the container's bounding box at
// mount time. When the map is mounted inside an animating sheet (the
// JobWizardModal slides in via `translateY`) or inside a step that just
// became visible (`step === 2`), the bounding box is briefly zero / pre-
// transition — Leaflet caches that, and the tiles render as gray /
// misaligned squares until something forces a recompute.
//
// The fix: call `map.invalidateSize()` once after mount (delayed enough
// for the open/transition to settle) AND subscribe a ResizeObserver so the
// modal's expand/collapse toggle ALSO triggers a recompute. We must mount
// this inside the <MapContainer> to access `useMap()`.
function MapResizer() {
  const map = useMap();
  useEffect(() => {
    // 250ms covers the wizard sheet's slide-in transition (400ms is the
    // sheet animation, but Leaflet only needs the container to be at its
    // final width — that lands earlier as height/translate animate in
    // parallel). We use a single trailing call rather than rAF-spam so
    // we don't fight the transition's per-frame work.
    const tid = window.setTimeout(() => map.invalidateSize(), 250);

    // Catches subsequent size changes — modal expand/collapse, viewport
    // resize, orientation change. Without this the user can swipe the
    // sheet up to fullscreen and the tiles freeze at the original
    // bounding box.
    const container = map.getContainer();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(container);
    }

    return () => {
      window.clearTimeout(tid);
      ro?.disconnect();
    };
  }, [map]);
  return null;
}

/** MapContainer only reads its center on mount. Keep the viewport with the
 * controlled marker when GPS (or a saved address) supplies new coordinates. */
function MapViewport({ center, requestId }: { center: [number, number]; requestId?: number }) {
  const map = useMap();
  const [lat, lng] = center;
  const previous = useRef({ lat, lng, requestId });
  useEffect(() => {
    const samePoint = previous.current.lat === lat && previous.current.lng === lng;
    if (samePoint && previous.current.requestId === requestId) return;
    previous.current = { lat, lng, requestId };
    map.stop();
    const zoom = Math.max(DEFAULT_ZOOM, map.getZoom());
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // A repeat fix after a manual pan only needs to restore the viewport.
    // A flight that skips all intermediate frames can leave the marker offset.
    if (reduceMotion || samePoint) {
      map.setView([lat, lng], zoom, { animate: false });
      return;
    }

    // GPS may be countries away from the fallback. Animate only the last
    // screen of travel instead of loading tiles at every intervening zoom.
    const destination = map.project([lat, lng], zoom);
    const start = map.project(map.getCenter(), zoom);
    const distance = start.distanceTo(destination);
    const size = map.getSize();
    const span = Math.max(size.x, size.y);
    if (distance > span && span > 0) {
      const approach = start.subtract(destination).multiplyBy(span / distance);
      map.setView(map.unproject(destination.add(approach), zoom), zoom, { animate: false });
    }
    map.flyTo([lat, lng], zoom, { animate: true, duration: 1 });
  }, [map, lat, lng, requestId]);
  // MapContainer owns removal and stops animations itself. Calling stop from
  // a child cleanup would access panes already removed by the parent.
  return null;
}

function Placeholder({ label }: { label: string }) {
  return (
    <div
      className="w-full rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center gap-2 text-slate-400"
      style={{ height: MAP_HEIGHT, fontSize: '12px', fontWeight: 600 }}
      role="img"
      aria-label={label}
    >
      <MapPin size={14} className="text-slate-400" />
      {label}
    </div>
  );
}

export function LocationMap({
  lat,
  lng,
  onCoordsChange,
  ariaLabel = 'Location map',
  placeholderLabel = 'Map preview unavailable',
  centerFallback,
  icon,
  height,
  centerRequestId,
}: LocationMapProps) {
  // Real captured coords win. If not yet captured AND a fallback is
  // provided, render the map at that fallback (the marker still
  // captures coords on drag). Without coords AND without fallback we
  // fall back to the static Placeholder for parity with the
  // pre-Phase-4 Google-Maps behaviour.
  const captured = useMemo<[number, number] | null>(
    () => (lat !== null && lng !== null ? [lat, lng] : null),
    [lat, lng],
  );
  const center = captured ?? centerFallback ?? null;

  const markerRef = useRef<LeafletMarker | null>(null);

  // Leaflet's drag-end event fires on the Marker itself; the new position is
  // read off the marker via getLatLng() rather than off the event payload so
  // we don't depend on a private LeafletEvent shape.
  const handleDragEnd = useCallback(() => {
    if (!onCoordsChange) return;
    const m = markerRef.current;
    if (!m) return;
    const next = m.getLatLng();
    onCoordsChange({ lat: next.lat, lng: next.lng });
  }, [onCoordsChange]);

  if (center === null) {
    return <Placeholder label={placeholderLabel} />;
  }

  const resolvedHeight = height ?? MAP_HEIGHT;
  const style: React.CSSProperties = {
    ...containerStyle,
    height: `${resolvedHeight}px`,
  };

  return (
    <div role="region" aria-label={ariaLabel} style={style}>
      <StreetMap
        center={center}
        zoom={DEFAULT_ZOOM}
        scrollWheelZoom={false}
        style={{ width: '100%', height: '100%' }}
      >
        <MapResizer />
        <MapViewport center={center} requestId={centerRequestId} />
        <Marker
          position={center}
          draggable={Boolean(onCoordsChange)}
          eventHandlers={{ dragend: handleDragEnd }}
          ref={markerRef}
          {...(icon ? { icon } : {})}
        />
      </StreetMap>
    </div>
  );
}
