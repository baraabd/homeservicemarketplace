// Always suggest real catalog rows. Everyday terms supplement the formal Arabic
// and English labels, but never silently select a category on the user's behalf.
const aliases: Record<string, string> = {
  plumbing:
    'مجلى مجلا مغسلة سباك سباكة خلاط مواسير تسريب تسرب يسرب حنفية صنبور حوض ماسورة مجاري مصفاي بالوعة ينقط صرف تسليك قسطل sink leak pipe tap plumber',
  electrical:
    'كهربائي كهربا كهرباء لمبة قاطع مقبس إنارة أسلاك فيش شريط بريز تماس قواطع فاز electrician socket light switch',
  'ac-repair':
    'مكيف مكيفات تكييف تبريد فريون يبرد بيبرد سبليت سبلت كوندشن براد ثلاجة fridge cooler',
  flooring: 'تبليط بلاط سيراميك موزاييك رخام باركيه tiles tiling ceramic parquet',
  painting: 'أدهن دهن بوية دهانات دهان صباغ طلاء نقاشة paint painter',
  carpentry: 'نجار أبواب باب خشب خزانة خزاين اثاث عفش furniture carpenter door wood',
  cleaning: 'نظافة تنظيف منظف تنظيفات كنب كنبايات سجاد شطف تعزيل cleaner',
  'appliance-repair': 'غسالة غسالات جلاية فرن نشافة غساله washer oven dryer',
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

// Common spoken fillers (especially short English words such as “is”)
// must not match unrelated specialty prefixes in dictated descriptions.
const fillers = new Set([
  'بدي',
  'عم',
  'ما',
  'من',
  'عندي',
  'في',
  'بس',
  'على',
  'مع',
  'تحت',
  'ان',
  'انا',
  'مو',
  'my',
  'the',
  'is',
  'it',
  'to',
  'in',
  'on',
  'and',
  'can',
  'you',
  'for',
  'with',
  'not',
]);

const generic = new Set([
  'صيانة',
  'صيانه',
  'تركيب',
  'تنظيف',
  'اصلاح',
  'repair',
  'service',
  'installation',
]);
export function matchServices<T extends { slug: string; labelAr: string; labelEn: string }>(
  services: T[],
  query: string,
) {
  const tokens = normalize(query)
    .split(' ')
    .filter((word) => word.length > 1 && !fillers.has(word));
  if (!tokens.length) return query.trim() ? [] : services;
  // Generic words should not outrank a specific fixture in a multi-word search.
  const specific = tokens.filter((token) => !generic.has(token));
  const matches = (words: string[]) =>
    services.filter(({ slug, labelAr, labelEn }) => {
      const terms = normalize([labelAr, labelEn, slug, aliases[slug]].join(' ')).split(' ');
      return words.some((word) => terms.some((term) => term.startsWith(word)));
    });
  if (!specific.length || specific.length === tokens.length) return matches(tokens);
  const primary = matches(specific);
  return primary.length ? primary : matches(tokens);
}
