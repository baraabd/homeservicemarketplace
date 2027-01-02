import { SERVICE_SPECIALTIES } from './service-catalog';

// Only cities with a public landing page. Names and service identifiers are
// reviewed alongside each guide, never inferred from free-form article text.
const cities = {
  aleppo: 'حلب',
  damascus: 'دمشق',
  hama: 'حماة',
  homs: 'حمص',
  latakia: 'اللاذقية',
  tartus: 'طرطوس',
};

type Topic = {
  cities?: (keyof typeof cities)[];
  services?: (typeof SERVICE_SPECIALTIES)[number]['slug'][];
};

const topics: Record<string, Topic> = {
  'moving-split-ac-aleppo': { cities: ['aleppo'], services: ['ac-repair'] },
  'aleppo-furniture': { cities: ['aleppo'], services: ['carpentry'] },
  'aleppo-home-wiring': { cities: ['aleppo'], services: ['electrical'] },
  'aleppo-homs-workshops': { cities: ['aleppo', 'homs'], services: ['carpentry'] },
  'aleppo-water-pressure': { cities: ['aleppo'], services: ['plumbing'] },
  'aleppo-workshop-power': { cities: ['aleppo'], services: ['carpentry', 'electrical'] },
  'building-safety-report': { services: ['fit-out'] },
  'damascus-ajami': { cities: ['damascus'], services: ['carpentry'] },
  'damascus-sham-cash': { cities: ['damascus'], services: ['electrical'] },
  'darayya-recycled-pavers': { services: ['flooring'] },
  'deir-ezzor-water-access': { services: ['plumbing'] },
  'electricity-bill-review': { services: ['electrical'] },
  'ghazlaniyah-water-treatment': { services: ['plumbing'] },
  'hama-cement': { cities: ['hama'], services: ['masonry'] },
  'hazimeh-water-waste': { services: ['cleaning'] },
  'home-rehab-assessment': { services: ['fit-out'] },
  'homs-rubble-removal': { cities: ['homs'] },
  'idlib-smart-meters': { services: ['plumbing'] },
  'jisr-first-client': { services: ['appliance-repair', 'ac-repair'] },
  'latakia-mosquito-control': { cities: ['latakia'], services: ['cleaning'] },
  'repair-quote-syp': { services: ['appliance-repair'] },
  'returning-artisans': { services: ['upholstery'] },
  'rural-damascus-lost-meter': { services: ['electrical'] },
  'sahm-sewer-connection': { services: ['plumbing'] },
  'salma-solar-lights': { services: ['solar-energy'] },
  'solar-quote-comparison': { services: ['solar-energy'] },
  'syria-prepaid-meters': { services: ['electrical'] },
  'syria-renewable-energy-plan': { services: ['solar-energy'] },
  'tartous-rain-drains': { cities: ['tartus'], services: ['plumbing'] },
  'vocational-courses': { services: ['ac-repair', 'carpentry', 'painting'] },
  'winter-heater-safety': { services: ['heaters'] },
};

export function guideTopicLinks(slug: string): { href: string; label: string }[] {
  if (!Object.hasOwn(topics, slug)) return [];
  const topic = topics[slug]!;
  return [
    ...(topic.cities ?? []).map((city) => ({
      href: '/cities/' + city,
      label: 'خدمات منزلية في ' + cities[city],
    })),
    ...SERVICE_SPECIALTIES.filter((row) => topic.services?.includes(row.slug)).map((row) => ({
      href: '/services/' + row.slug,
      label: row.labelAr,
    })),
  ];
}
