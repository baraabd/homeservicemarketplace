import type { ProxyOptions } from 'vite';

// Match the anonymous, document-only routes used by the production web image.
export function publishingProxy(target: string | undefined): Record<string, ProxyOptions> {
  if (!target) return {};
  const rules = [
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
          });
        },
      };
      return [match.slice(0, -1) + '(?:[?].*)?$', options];
    }),
  );
}
