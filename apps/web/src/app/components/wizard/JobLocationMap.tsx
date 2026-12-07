import { useMemo } from 'react';
import { divIcon } from 'leaflet';
import { LocationMap, type LocationMapProps } from '../ds/LocationMap';
import { iconForCategorySlug } from '../../../lib/provider/available-jobs-adapter';

type Props = Omit<LocationMapProps, 'icon'> & { categorySlug: string | null };

export default function JobLocationMap({ categorySlug, ...props }: Props) {
  // Only trusted presentation icons enter Leaflet's HTML, never catalog labels
  // or administrator-supplied markup. Translations do not change the identity.
  const icon = useMemo(
    () =>
      divIcon({
        className: 'job-wizard-pin',
        html: `
          <div class="relative w-10 h-10 rounded-2xl flex items-center justify-center shadow-xl border-2 border-white" style="background:#f59e0b;">
            <span style="font-size:18px;line-height:1;">${iconForCategorySlug(categorySlug)}</span>
          </div>
        `,
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      }),
    [categorySlug],
  );
  return <LocationMap {...props} icon={icon} />;
}
