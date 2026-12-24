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

export function ServiceArtwork({ slug }: { slug: string }) {
  return (
    <span
      aria-hidden="true"
      className="block h-14 w-14 bg-no-repeat"
      style={artwork.get(slug) ?? artwork.get('services-other')}
    />
  );
}
