import { useEffect } from 'react';

export function usePublicPage(title: string, description: string, path: string, service?: string) {
  useEffect(() => {
    const previous = document.title;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const old = meta?.content;
    const canonical = document.createElement('link');
    canonical.rel = 'canonical';
    canonical.href = new URL(path, location.origin).href;
    const schema = document.createElement('script');
    schema.type = 'application/ld+json';
    schema.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': service ? 'Service' : 'CollectionPage',
      name: service || title,
      description,
      url: canonical.href,
    });
    if (title) {
      document.title = title;
      if (meta) meta.content = description;
      document.head.append(canonical, schema);
    }
    return () => {
      document.title = previous;
      if (meta) meta.content = old ?? '';
      canonical.remove();
      schema.remove();
    };
  }, [title, description, path, service]);
}
