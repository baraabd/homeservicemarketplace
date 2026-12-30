import { useEffect } from 'react';
import { useLang } from '../../i18n/LanguageContext';
import { SITE, searchHead, type PageIdentity } from './search-identity';

// Only replace our own head elements. In particular, keep the build's CSP and
// any ownership verification tags intact across navigation and language changes.
export function usePublicPage(
  { title, description, path, service, city }: PageIdentity,
  unavailable = false,
) {
  const ar = useLang().lang === 'ar';
  useEffect(() => {
    const clear = () =>
      document.head.querySelectorAll('[data-bamrak-head]').forEach((node) => node.remove());
    const append = (element: HTMLElement) => {
      element.setAttribute('data-bamrak-head', '');
      document.head.append(element);
    };
    if (!title && !unavailable) return;
    clear();
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (unavailable) {
      const robots = document.createElement('meta');
      robots.name = 'robots';
      robots.content = 'noindex';
      append(robots);
      document.title = ar ? 'الصفحة غير متاحة | بأمرك' : 'Page unavailable | BAmrak';
      if (meta) meta.content = '';
    } else {
      const origin =
        location.hostname === 'www.bamrak.com' || !/^https?:$/.test(location.protocol)
          ? SITE
          : location.origin;
      const head = searchHead({ title, description, path, service, city }, ar, origin);
      document.title = title;
      if (meta) meta.content = description;
      const canonical = document.createElement('link');
      canonical.rel = 'canonical';
      canonical.href = head.url;
      append(canonical);
      for (const [key, value] of Object.entries(head.meta)) {
        const tag = document.createElement('meta');
        tag.setAttribute(key.startsWith('og:') ? 'property' : 'name', key);
        tag.content = value;
        append(tag);
      }
      const schema = document.createElement('script');
      schema.type = 'application/ld+json';
      schema.textContent = head.json;
      append(schema);
    }
    return () => {
      clear();
      document.title = 'بأمرك | BAmrak';
      if (meta) meta.content = '';
    };
  }, [title, description, path, service, city, ar, unavailable]);
}
