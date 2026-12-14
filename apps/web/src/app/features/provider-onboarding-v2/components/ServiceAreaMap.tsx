import { useEffect, useMemo, useState } from 'react';
import type { ProviderWorkAreaCity } from '@homeservicemarketplace/contracts';
import { divIcon, DomEvent, type LatLngTuple, type Marker as LeafletMarker } from 'leaflet';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { Minus, Plus, Crosshair, Globe, MapPin } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import { ProviderButton } from '../../provider-ui';
import { SERVICE_AREA_COPY, type Lang } from '../copy/service-area-copy';
import { countryName } from '../copy/market-copy';
import {
  catalogExtent,
  cityCenter,
  type ServiceAreaBounds,
  type ServiceAreaPoint,
} from '../../provider-work-area/work-area-viewport';
import './service-area-map.css';

interface Props {
  point: ServiceAreaPoint | null;
  radiusKm: number;
  editable: boolean;
  lang: Lang;
  countryCode?: string | null;
  city?: ProviderWorkAreaCity;
  cities: readonly ProviderWorkAreaCity[];
  /** A country or city can move the camera, but only a private point places a pin. */
  bounds?: ServiceAreaBounds | null;
  /** Returns false when the point was not accepted, so a dragged pin can be
   *  put back where the server still has it. */
  onSelect: (point: ServiceAreaPoint) => boolean;
}

// The world centre is only a viewport, never a suggested or persisted home.
const WORLD: LatLngTuple = [20, 0];
const pin = divIcon({
  className: 'pv-service-area-pin',
  html: '<svg viewBox="0 0 32 40" aria-hidden="true"><path d="M16 39C13 33 1 22 1 16a15 15 0 1 1 30 0c0 6-12 17-15 23Z" fill="currentColor" stroke="white" stroke-width="2"/><circle cx="16" cy="16" r="5" fill="white"/></svg>',
  iconSize: [44, 48],
  iconAnchor: [22, 48],
});

function MapInteraction({
  point,
  radiusKm,
  editable,
  lang,
  bounds,
  city,
  cities,
  countryCode,
  onSelect,
}: Props) {
  const copy = SERVICE_AREA_COPY[lang];
  const map = useMap();
  const [moving, setMoving] = useState(false);
  const cityPoint = city && cityCenter(city, bounds);
  const target = point ?? cityPoint;
  const { lat, lng } = target ?? {};
  const pinned = !!point;
  const extent = useMemo(() => bounds ?? catalogExtent(cities), [bounds, cities]);
  const { south, west, north, east } = target ? {} : (extent ?? {});
  const country = countryCode ? countryName(countryCode, lang) : '';
  const cityLabel = cityPoint && city ? (lang === 'ar' && city.nameAr) || city.nameEn : '';
  const label = point
    ? copy.selectedPoint
    : [cityLabel, country].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
  const Icon = point ? Crosshair : cityLabel ? MapPin : Globe;
  useMapEvents({
    click: (event) => {
      if (editable && !moving) {
        const selected = event.latlng.wrap();
        onSelect({ lat: selected.lat, lng: selected.lng });
      }
    },
  });
  useEffect(() => {
    const element = map.getContainer();
    element.setAttribute('role', 'region');
    element.setAttribute('aria-label', copy.mapInstructions);
    // Leaflet focuses the map on mousedown and restores only window scroll.
    // In the onboarding scrollport, that focus can move a partly visible map
    // before click coordinates are converted, selecting a different place.
    // Focus the surface first without scrolling; native controls and markers
    // keep their own focus, and Leaflet still handles keyboard/drag/touch input.
    const focusSurface = (event: MouseEvent) => {
      const target = event.target;
      if (
        event.button !== 0 ||
        !(target instanceof Element) ||
        target.closest(
          'a, button, input, select, textarea, [contenteditable], .leaflet-control, .leaflet-marker-icon',
        )
      )
        return;
      element.focus({ preventScroll: true });
    };
    element.addEventListener('mousedown', focusSurface, true);
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(element);
    map.invalidateSize();
    return () => {
      element.removeEventListener('mousedown', focusSurface, true);
      observer.disconnect();
    };
  }, [map, copy.mapInstructions]);
  useEffect(() => {
    // Leaflet cancels an earlier flight when starting a new one. Depend on
    // coordinates, not response objects, so a save cannot undo a manual pan.
    const element = map.getContainer();
    const settle = () => {
      element.setAttribute('aria-busy', 'false');
      setMoving(false);
    };
    const animate = !pinned && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const options = { animate, duration: 0.6 };
    setMoving(animate);
    element.setAttribute('aria-busy', String(animate));
    map.once('moveend', settle);
    if (lat !== undefined && lng !== undefined) {
      map.flyTo([lat, lng], pinned ? Math.max(Math.round(map.getZoom()), 13) : 11, options);
    } else if (
      south !== undefined &&
      west !== undefined &&
      north !== undefined &&
      east !== undefined
    ) {
      map.flyToBounds(
        [
          [south, west],
          [north, east],
        ],
        { ...options, padding: [16, 16], maxZoom: 8 },
      );
    } else {
      map.setView(WORLD, 2, { animate: false });
    }
    return () => {
      map.off('moveend', settle);
    };
  }, [map, lat, lng, pinned, south, west, north, east]);
  return (
    <>
      <div role="status" className="pv-service-area-label" data-testid="service-area-focus">
        {label ? (
          <span key={label}>
            <Icon size={16} aria-hidden="true" />
            <bdi>{label}</bdi>
          </span>
        ) : null}
      </div>
      {!point && cityPoint ? (
        <CircleMarker
          center={[cityPoint.lat, cityPoint.lng]}
          radius={7}
          pathOptions={{ color: '#fff', weight: 3, fillColor: 'var(--pv-accent)', fillOpacity: 1 }}
          interactive={false}
        />
      ) : null}
      {point ? (
        <>
          <Circle
            center={[point.lat, point.lng]}
            radius={radiusKm * 1000}
            pathOptions={{ color: 'var(--pv-accent)', fillOpacity: 0.08, weight: 1 }}
            interactive={false}
          />
          <Marker
            position={[point.lat, point.lng]}
            icon={pin}
            draggable={editable}
            title={copy.selectedPoint}
            alt={copy.selectedPoint}
            eventHandlers={{
              dragend: (event) => {
                if (!editable) return;
                const marker = event.target as LeafletMarker;
                const next = marker.getLatLng().wrap();
                // A refused drop goes back to the point that is still stored.
                if (!onSelect({ lat: next.lat, lng: next.lng })) {
                  marker.setLatLng([point.lat, point.lng]);
                }
              },
            }}
          />
        </>
      ) : null}
      <div
        className="pv-service-area-controls"
        ref={(node) => {
          if (node) DomEvent.disableClickPropagation(node);
        }}
      >
        <ProviderButton
          tone="secondary"
          disabled={moving}
          aria-label={copy.zoomIn}
          onClick={() => map.zoomIn()}
        >
          <Plus size={20} aria-hidden="true" />
        </ProviderButton>
        <ProviderButton
          tone="secondary"
          disabled={moving}
          aria-label={copy.zoomOut}
          onClick={() => map.zoomOut()}
        >
          <Minus size={20} aria-hidden="true" />
        </ProviderButton>
      </div>
      {editable ? (
        <div
          className="pv-service-area-centre"
          ref={(node) => {
            if (node) DomEvent.disableClickPropagation(node);
          }}
        >
          <ProviderButton
            tone="secondary"
            data-testid="service-area-use-centre"
            disabled={moving}
            onClick={() => {
              const next = map.getCenter().wrap();
              onSelect({ lat: next.lat, lng: next.lng });
            }}
          >
            <Crosshair size={18} aria-hidden="true" />
            {copy.useMapCentre}
          </ProviderButton>
        </div>
      ) : null}
    </>
  );
}

export default function ServiceAreaMap(props: Props) {
  const copy = SERVICE_AREA_COPY[props.lang];
  const [tileError, setTileError] = useState(false);
  return (
    <div className="pv-service-area-map" data-testid="service-area-map">
      <MapContainer
        center={props.point ? [props.point.lat, props.point.lng] : WORLD}
        zoom={props.point ? 13 : 2}
        minZoom={2}
        maxZoom={19}
        zoomControl={false}
        touchZoom
        dragging
        keyboard
        scrollWheelZoom={false}
        worldCopyJump
        maxBounds={[
          [-85, -180],
          [85, 180],
        ]}
        maxBoundsViscosity={1}
        className="w-full"
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          eventHandlers={{
            tileerror: () => setTileError(true),
            tileload: () => setTileError(false),
          }}
        />
        <MapInteraction {...props} />
      </MapContainer>
      {props.city && !props.point && !cityCenter(props.city, props.bounds) ? (
        <p role="status" className="px-3 py-2 text-pv-help text-pv-muted">
          {copy.cityCenterUnavailable}
        </p>
      ) : null}
      {tileError ? (
        <p role="status" className="px-3 py-2 text-pv-help text-pv-muted">
          {copy.mapUnavailable}
        </p>
      ) : null}
    </div>
  );
}
