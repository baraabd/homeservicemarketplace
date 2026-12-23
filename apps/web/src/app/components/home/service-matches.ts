import type { ServiceCategorySummary } from '@homeservicemarketplace/contracts';

// Always suggest real catalog rows. Everyday terms supplement the formal Arabic
// and English labels, but never silently select a category on the user's behalf.
const aliases: Record<string, string> = {
  plumbing: 'سباك سباكة تسريب تسرب يسرب حنفية صنبور حوض ماسورة مجاري sink leak pipe tap plumber',
  electrical: 'كهربائي قاطع مقبس إنارة أسلاك electrician socket light switch',
  'ac-repair': 'مكيف تكييف تبريد براد ثلاجة fridge cooler',
  flooring: 'تبليط بلاط سيراميك رخام باركيه tiles tiling ceramic parquet',
  painting: 'دهانات دهان صباغ طلاء paint painter',
  carpentry: 'نجار أبواب خشب carpenter door wood',
  cleaning: 'نظافة تنظيف منظف cleaner',
  'appliance-repair': 'غسالة فرن نشافة washer oven dryer',
};

function normalize(text: string) {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\p{M}ـ]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/(^| )ال/gu, '$1');
}

export function matchServices(services: ServiceCategorySummary[], query: string) {
  const tokens = normalize(query)
    .split(' ')
    .filter((word) => word.length > 1);
  if (!tokens.length) return services;
  return services.filter(({ slug, labelAr, labelEn }) => {
    const terms = normalize([labelAr, labelEn, slug, aliases[slug]].join(' ')).split(' ');
    return tokens.some((word) => terms.some((term) => term.startsWith(word)));
  });
}
