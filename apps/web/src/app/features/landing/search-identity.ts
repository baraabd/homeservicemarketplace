export const SITE = 'https://bamrak.com';
export const socialProfiles = [
  { label: 'Facebook', href: 'https://www.facebook.com/1108273109038098' },
  { label: 'Instagram', href: 'https://www.instagram.com/bamrak2026/' },
  { label: 'TikTok', href: 'https://www.tiktok.com/@b.amrak' },
  { label: 'Threads', href: 'https://www.threads.com/@bamrak2026' },
];

export type SearchPage = {
  path: string;
  title: string;
  description: string;
  heading: string;
  sections: { heading: string; text: string }[];
  links: { href: string; label: string }[];
  city?: string;
  service?: string;
};
export function homeCopy(ar: boolean) {
  return ar
    ? {
        title: 'بأمرك BAmrak | منصة الخدمات المنزلية والصيانة في سوريا',
        description:
          'بأمرك BAmrak منصة سورية لطلب الخدمات المنزلية والصيانة. ابحث عن كهربائي أو فني تكييف أو نجار أو خدمات تنظيف، وقارن عروض المهنيين واختر الأنسب لك.',
        intro:
          'بأمرك (BAmrak) منصة للخدمات المنزلية والصيانة في سوريا. صِف ما تحتاجه وقارن عروض المهنيين واختر السعر والموعد المناسبين لك.',
        heading: 'صيانة بيتك، بأمرك وعلى أصولها',
      }
    : {
        title: 'BAmrak | Home services and repairs in Syria',
        description:
          'Find electricians, air conditioning technicians, carpenters and cleaning services in Syria. Compare quotes and book through BAmrak.',
        intro:
          'BAmrak connects households with professionals in Syria. Describe the job, compare offers and choose a price and time that work for you.',
        heading: 'Home repairs, your way.',
      };
}

export type PageIdentity = Pick<SearchPage, 'title' | 'description' | 'path' | 'city' | 'service'>;
export function breadcrumbs(page: PageIdentity, ar: boolean) {
  const links = [{ href: '/', label: ar ? 'بأمرك' : 'BAmrak' }];
  const parts = page.path.split('?')[0].split('/').filter(Boolean);
  if (parts[0] === 'tools' && parts.length > 1)
    links.push({ href: '/tools', label: ar ? 'حاسبات المنزل' : 'Home calculators' });
  if (parts[0] === 'cities' && parts.length > 1) {
    links.push({ href: '/cities', label: ar ? 'المدن' : 'Cities' });
    if (parts.length > 2 && page.city)
      links.push({ href: '/cities/' + parts[1], label: page.city });
  }
  if (parts.length)
    links.push({ href: page.path, label: page.service || page.city || page.title.split(' | ')[0] });
  return links;
}

export function searchHead(page: PageIdentity, ar: boolean, origin: string) {
  const root = origin + '/';
  const url = new URL(page.path, root).href;
  const brand = ar ? 'بأمرك' : 'BAmrak';
  const publisher = {
    '@type': 'Organization',
    '@id': root + '#organization',
    name: 'بأمرك',
    alternateName: 'BAmrak',
    url: root,
    logo: root + 'bamrak/mark.svg',
    sameAs: socialProfiles.map((item) => item.href),
  };
  const website = {
    '@type': 'WebSite',
    '@id': root + '#website',
    url: root,
    name: 'بأمرك',
    alternateName: ['BAmrak', 'بامرك', 'bamrak.com'],
    publisher,
  };
  const trail = breadcrumbs(page, ar);
  const type =
    page.path === '/about'
      ? 'AboutPage'
      : page.path.startsWith('/apps/') || page.path === '/press' || page.path.startsWith('/tools/')
        ? 'WebPage'
        : 'CollectionPage';
  const document = {
    '@type': page.service ? 'WebPage' : type,
    '@id': url + '#page',
    name: page.title,
    url,
    description: page.description,
    inLanguage: ar ? 'ar-SY' : 'en',
    isPartOf: website,
    ...(page.path.startsWith('/tools/')
      ? {
          mainEntity: {
            '@type': 'WebApplication',
            name: page.title.split(' | ')[0],
            url,
            applicationCategory: 'UtilitiesApplication',
            operatingSystem: 'Any',
            inLanguage: ar ? 'ar-SY' : 'en',
            isAccessibleForFree: true,
          },
        }
      : {}),
    ...(trail.length > 1
      ? {
          breadcrumb: {
            '@type': 'BreadcrumbList',
            itemListElement: trail.map((link, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              name: link.label,
              item: new URL(link.href, root).href,
            })),
          },
        }
      : {}),
  };
  const data = page.service
    ? {
        '@type': 'Service',
        name: page.service,
        url,
        description: page.description,
        areaServed: page.city
          ? {
              '@type': 'City',
              name: page.city,
              containedInPlace: { '@type': 'Country', name: 'Syria' },
            }
          : { '@type': 'Country', name: 'Syria' },
        broker: { '@id': publisher['@id'] },
        mainEntityOfPage: document,
      }
    : document;
  return {
    url,
    meta: {
      'og:title': page.title,
      'og:description': page.description,
      'og:type': 'website',
      'og:site_name': brand,
      'og:url': url,
      'og:locale': ar ? 'ar_SY' : 'en_US',
      'og:image': root + 'bamrak/villa.webp',
      'twitter:card': 'summary_large_image',
    },
    json: JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c'),
  };
}
