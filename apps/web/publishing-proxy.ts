import type { ProxyOptions } from 'vite';

// Match the anonymous, document-only routes used by the production web image.
export function publishingProxy(target: string | undefined): Record<string, ProxyOptions> {
  if (!target) return {};
  const rules = [
    ['^/sitemap-neighborhoods[.]xml$', '/v1/neighborhood-pages/sitemap'],
    ['^/cities/([a-z0-9-]+)/neighborhoods/?$', '/v1/neighborhood-pages/cities/$1'],
    ['^/cities/([a-z0-9-]+)/neighborhoods/([a-z0-9-]+)/?$', '/v1/neighborhood-pages/cities/$1/$2'],
    [
      '^/cities/([a-z0-9-]+)/neighborhoods/([a-z0-9-]+)/([a-z0-9-]+)/?$',
      '/v1/neighborhood-pages/cities/$1/$2/$3',
    ],
    ['^/guides-archive/?$', '/v1/editorial/archive'],
    ['^/guides-archive/([1-9][0-9]{0,4})/?$', '/v1/editorial/archive/$1'],
    ['^/guides/([a-z0-9-]+)/?$', '/v1/editorial/guides/$1'],
    ['^/professionals/([a-f0-9-]+)/?$', '/v1/public-profile/$1'],
    ['^/sitemap-guides[.]xml$', '/v1/editorial/sitemap'],
    ['^/sitemap-professionals[.]xml$', '/v1/public-profile/sitemap'],
  ];
  return Object.fromEntries(
    rules.map(([match, path]) => {
      const route = new RegExp(match);
      const options: ProxyOptions = {
        target,
        changeOrigin: true,
        bypass(req) {
          if (req.method !== 'GET' && req.method !== 'HEAD') return false;
        },
        rewrite(url) {
          return url.split('?')[0].replace(route, path);
        },
        configure(proxy) {
          proxy.on('proxyReq', (req) => {
            for (const name of req.getHeaderNames()) if (name !== 'host') req.removeHeader(name);
          });
          proxy.on('proxyRes', (res) => {
            delete res.headers['set-cookie'];
            if (path.startsWith('/v1/neighborhood-pages/')) {
              const robots = res.headers['x-bamrak-robots'];
              if (robots) res.headers['x-robots-tag'] = robots;
              else delete res.headers['x-robots-tag'];
              delete res.headers['x-bamrak-robots'];
            }
          });
        },
      };
      return [match.slice(0, -1) + '(?:[?].*)?$', options];
    }),
  );
}
