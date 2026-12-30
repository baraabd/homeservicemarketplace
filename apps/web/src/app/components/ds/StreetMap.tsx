import { useId, type CSSProperties } from 'react';
import {
  MapContainer,
  TileLayer,
  type MapContainerProps,
  type TileLayerProps,
} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import './street-map.css';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

type Props = MapContainerProps & {
  tileKey?: string;
  tileEvents?: TileLayerProps['eventHandlers'];
};

/** One light street style. Each screen still owns its camera, gestures and overlays. */
export function StreetMap({ children, className = '', style, tileKey, tileEvents, ...map }: Props) {
  // A queue can show several maps. Closing one must not remove another's filter.
  const palette = useId();
  const surface: CSSProperties & { '--street-palette': string } = {
    ...style,
    '--street-palette': `url("#${palette}")`,
  };

  return (
    <MapContainer {...map} className={`street-map ${className}`} style={surface}>
      <StreetPalette id={palette} />
      <TileLayer
        key={tileKey}
        url={TILES}
        maxZoom={19}
        attribution={ATTRIBUTION}
        eventHandlers={tileEvents}
      />
      {children}
    </MapContainer>
  );
}

// Standard OSM tiles contain the labels and artwork in one bitmap. Work in
// sRGB on the tiles alone, without reading pixels or redrawing during a pan.
function StreetPalette({ id }: { id: string }) {
  return (
    <svg aria-hidden="true" focusable="false" width="0" height="0" className="absolute">
      <defs>
        <filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
          {/* Channel differences isolate warm roads, blue water and green parks.
              Thresholds keep the beige building outlines out of the road tint. */}
          <feColorMatrix
            in="SourceGraphic"
            result="masks"
            values="6 0 -6 0 -.68
                    -3 -2 5 0 -.22
                    -2 3.5 -1.5 0 -.22
                    0 0 0 1 0"
          />
          {/* The columns mix slate, cyan and mint. Bias the deltas by 0.5
              so negative values survive clamping until the final addition. */}
          <feColorMatrix
            in="masks"
            result="tints"
            values="-.33 -.49 -.052 0 .5
                    -.23 -.062 .16 0 .5
                    -.112 .034 .062 0 .5
                    0 0 0 1 0"
          />
          {/* Lift midtones on dense blocks while keeping street names dark. */}
          <feColorMatrix in="SourceGraphic" type="saturate" values=".12" />
          <feComponentTransfer result="base">
            <feFuncR type="table" tableValues=".15 .23 .32 .46 .62 .78 .878 .934 1" />
            <feFuncG type="table" tableValues=".18 .24 .33 .47 .63 .79 .885 .938 1" />
            <feFuncB type="table" tableValues=".21 .25 .34 .48 .64 .80 .893 .943 1" />
          </feComponentTransfer>
          <feComposite
            in="base"
            in2="tints"
            operator="arithmetic"
            k2="1"
            k3="1"
            k4="-.5"
            result="streets"
          />
          {/* Restore dark labels and POI symbols (including red medical signs)
              without restoring the warm road fills underneath. */}
          <feColorMatrix
            in="SourceGraphic"
            values=".9 0 0 0 .06
                    0 .9 0 0 .07
                    0 0 .9 0 .08
                    -.8 -2 -.4 0 1.94"
          />
          <feComposite operator="over" in2="streets" />
        </filter>
      </defs>
    </svg>
  );
}
