import { useMemo } from 'react';
import { divIcon } from 'leaflet';
import { LocationMap, type LocationMapProps } from '../ds/LocationMap';
import { markerArtwork } from '../home/service-artwork';

type Props = Omit<LocationMapProps, 'icon'> & { categorySlug: string | null };

export default function JobLocationMap({ categorySlug, ...props }: Props) {
  // Only trusted presentation icons enter Leaflet's HTML, never catalog labels
  // or administrator-supplied markup. Translations do not change the identity.
  const icon = useMemo(
    () =>
      divIcon({
        className: 'job-wizard-pin',
        html: `
          <div class="relative w-10 h-10 rounded-full flex items-center justify-center shadow-md border-[3px] border-white bg-amber-500">
            ${markerArtwork(categorySlug).outerHTML}
          </div>
        `,
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      }),
    [categorySlug],
  );
  return <LocationMap {...props} icon={icon} />;
}
