import { useState } from 'react';
import {
  Droplets,
  Flower2,
  Leaf,
  Moon,
  Settings,
  Snowflake,
  Sparkles,
  Sun,
  Wind,
} from 'lucide-react';
import type { ServiceCategorySummary as Service } from '@homeservicemarketplace/contracts';
import { ServiceArtwork } from '../../components/home/ServiceArtwork';
import { heroSizes, heroSrcSet } from './hero-image';
import { useHouseScene } from './house-scene';
import './interactive-house.css';

// Physical positions follow the image in both languages. Missing services leave
// their spot empty instead of changing the location of every other shortcut.
const spots = [
  { slug: 'ac-repair', left: '16%', top: '12%', cue: <Wind /> },
  { slug: 'electrical', left: '84%', top: '12%' },
  { slug: 'cleaning', left: '4%', top: '35%', cue: <Sparkles /> },
  { slug: 'plumbing', left: '96%', top: '35%', cue: <Droplets /> },
  { slug: 'painting', left: '3%', top: '58%' },
  { slug: 'appliance-repair', left: '97%', top: '58%', cue: <Settings /> },
  { slug: 'carpentry', left: '14%', top: '81%' },
  { slug: 'flooring', left: '86%', top: '81%' },
];
const motifs = { winter: Snowflake, spring: Flower2, summer: Sun, autumn: Leaf };

type Props = {
  services: readonly Service[];
  ar: boolean;
  professional: boolean;
  disabled: boolean;
  selectedSlug?: string | null;
  onSelect: (service: Service) => void;
};

export function InteractiveHouse({
  services,
  ar,
  professional,
  disabled,
  selectedSlug,
  onSelect,
}: Props) {
  const { period, season } = useHouseScene();
  const [preview, setPreview] = useState<string | null>(null);
  const choices = spots.flatMap(({ slug, left, top, cue }) => {
    const item = services.find((s) => s.slug === slug && s.isLeaf);
    if (!item) return [];
    const label = ar ? item.labelAr || item.labelEn : item.labelEn || item.labelAr;
    return [{ item, label, left, top, cue }];
  });
  const active = choices.find(
    ({ item }) => item.slug === (disabled ? null : (preview ?? selectedSlug)),
  );
  const effect = active?.item.slug;
  const Motif = season === 'summer' && period === 'night' ? Moon : motifs[season];
  const groupName = professional
    ? ar
      ? 'اختر مهنتك من البيت'
      : 'Choose your trade on the house'
    : ar
      ? 'اختر خدمة من البيت'
      : 'Choose a service on the house';

  return (
    <div
      className="bm-villa bm-house"
      role={choices.length ? 'group' : undefined}
      aria-label={choices.length ? groupName : undefined}
      data-period={period}
      data-season={season}
      data-pro={professional}
    >
      <div className="bm-orbit" aria-hidden="true">
        <Motif className="bm-house-motif" />
      </div>
      <img
        alt=""
        src="/bamrak/villa.webp"
        sizes={heroSizes}
        srcSet={heroSrcSet}
        {...{ fetchpriority: 'high' }}
        decoding="async"
        width="980"
        height="980"
      />
      <div className="bm-house-light" aria-hidden="true" />
      {effect && (
        <div className="bm-house-effect" key={effect} data-effect={effect} aria-hidden="true">
          {active?.cue}
        </div>
      )}
      {choices.map(({ item, label, left, top }) => (
        <button
          key={item.id}
          className="bm-house-spot"
          style={{ left, top }}
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-pressed={selectedSlug === item.slug}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse') setPreview(item.slug);
          }}
          onPointerLeave={() => setPreview(null)}
          onFocus={() => setPreview(item.slug)}
          onBlur={() => setPreview(null)}
          onClick={() => {
            setPreview(null);
            onSelect(item);
          }}
        >
          <ServiceArtwork slug={item.slug} size={32} />
        </button>
      ))}
      {active && (
        <span className="bm-house-caption" aria-hidden="true">
          {active.label}
        </span>
      )}
    </div>
  );
}
