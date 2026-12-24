import primary from '../../../assets/services/primary.webp';
import additional from '../../../assets/services/additional.webp';

// Sprite coordinates follow the artwork, independent of catalogue order and locale.
const sheets = [
  {
    url: primary,
    columns: 3,
    slugs: [
      'ac-repair',
      'plumbing',
      'electrical',
      'cleaning',
      'carpentry',
      'painting',
      'appliance-repair',
      'flooring',
      'services-other',
    ],
  },
  {
    url: additional,
    columns: 4,
    slugs: [
      'solar-energy',
      'upholstery',
      'masonry',
      'fit-out',
      'heaters',
      'electronics-medical',
      'smart-home',
      'tile-polishing',
      'elevators',
      'metalwork',
      'glass',
      'aluminium',
      'satellite',
      'gardening',
      'general',
    ],
  },
];

const artwork = new Map(
  sheets.flatMap(({ url, columns, slugs }) =>
    slugs.map((slug, index) => {
      const step = 100 / (columns - 1);
      const size = columns * 100 + '%';
      return [
        slug,
        {
          backgroundImage: `url("${url}")`,
          backgroundSize: `${size} ${size}`,
          backgroundPosition: `${(index % columns) * step}% ${Math.floor(index / columns) * step}%`,
        },
      ] as const;
    }),
  ),
);

export function artworkStyle(slug?: string | null, size?: number) {
  const key = slug === 'air-conditioning' ? 'ac-repair' : slug;
  return {
    ...(artwork.get(key ?? '') ?? artwork.get('services-other')),
    width: size,
    height: size,
    backgroundRepeat: 'no-repeat',
  };
}

export function markerArtwork(slug?: string | null) {
  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  Object.assign(icon.style, artworkStyle(slug), {
    display: 'block',
    width: '30px',
    height: '30px',
  });
  return icon;
}
