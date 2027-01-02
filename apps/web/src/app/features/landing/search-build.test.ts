import { ORGANIC_TARGETS } from '@homeservicemarketplace/contracts';
import { heroSizes, heroSrcSet } from './hero-image';
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { publishingProxy } from '../../../../publishing-proxy';
import { publicPages, searchAssets, publicHtml } from '../../../../search-build';
import { SITE, searchHead, socialProfiles } from './search-identity';
import { localPages } from './local/content';

const template = readFileSync('index.html', 'utf8');
const files = searchAssets(template);
const pages = publicPages();

describe('BAmrak static search documents', () => {
  it('exposes the live archive before hydration and only proxies anonymous archive paths', () => {
    expect(files['guides.html']).toContain('href="/guides-archive"');
    const proxies = Object.entries(publishingProxy('https://api.example.com'));
    const rewrite = (path: string) =>
      proxies.find(([rule]) => new RegExp(rule).test(path))?.[1].rewrite?.(path);
    expect(rewrite('/guides-archive?ignored=1')).toBe('/v1/editorial/archive');
    expect(rewrite('/guides-archive/2/?ignored=1')).toBe('/v1/editorial/archive/2');
    for (const path of [
      '/guides-archive/01',
      '/guides-archive/100000',
      '/guides-archive/admin',
      '/guides?page=2',
    ])
      expect(rewrite(path)).toBeUndefined();
  });

  it('reserves the anonymous neighborhood endpoints ahead of general city and service paths', () => {
    const proxies = Object.entries(publishingProxy('https://api.example.com'));
    const rewrite = (path: string) =>
      proxies.find(([rule]) => new RegExp(rule).test(path))?.[1].rewrite?.(path);
    const base = '/cities/aleppo/neighborhoods';
    expect(files['cities/aleppo.html']).toContain('href="/cities/aleppo/neighborhoods"');
    const target = '/v1/neighborhood-pages/cities/aleppo';
    for (const tail of ['', '/hamdaniya', '/hamdaniya/electrical']) {
      expect(rewrite(base + tail + '/?ignored=yes')).toBe(target + tail);
    }
    expect(rewrite('/sitemap-neighborhoods.xml')).toBe('/v1/neighborhood-pages/sitemap');
    for (const path of [
      '/cities/aleppo',
      '/cities/aleppo/ac-repair',
      base + '/bad/extra/path',
      base + '/bad%2fpath',
      base + '/UPPER',
      base + '/../private',
    ])
      expect(rewrite(path)).toBeUndefined();
    const config = readFileSync('nginx.conf', 'utf8');
    expect(config.indexOf('location ~ ^/(?:cities/[^/]+/neighborhoods')).toBeGreaterThan(0);
    expect(config.indexOf('location ~ ^/(?:cities/[^/]+/neighborhoods')).toBeLessThan(
      config.indexOf('location ~ ^/(cities'),
    );
  });

  it('generates one XML location per unique, curated page without account or duplicate URLs', () => {
    const xml = files['sitemap.xml'];
    expect(files['robots.txt']).toContain('Sitemap: ' + SITE + '/sitemap.xml');
    const locations = Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g), (m) => m[1]);
    expect(locations).toEqual(pages.map((page) => SITE + page.path));
    expect(new Set(locations).size).toBe(locations.length);
    expect(locations.length).toBeGreaterThanOrEqual(41);
    expect(locations.join(' ')).not.toMatch(
      /\/(admin|technical|provider|select|login|signup|explore|home|auth)\b|\?/,
    );
    expect(files['app.html']).toBe(template);
    expect(files['app.html']).not.toContain('data-bamrak-head');
  });
  it('keeps recovery copy out of the app shell and all generated search documents', () => {
    const documents = Object.entries(files).filter(([name]) => name.endsWith('.html'));
    expect(documents).toHaveLength(pages.length + 1);
    for (const [name, html] of documents) {
      expect(html, name).not.toMatch(
        /تعذّ?ر بدء التطبيق|The application could not start|إعادة المحاولة \/ Retry/iu,
      );
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      expect(parsed.querySelector('#startup-error, #startup-retry'), name).toBeNull();
      expect(parsed.querySelector('#startup-loading[data-nosnippet]'), name).toBeTruthy();
      expect(parsed.querySelector('#root')!.closest('[data-nosnippet]'), name).toBeNull();
      if (name !== 'app.html') {
        expect(parsed.querySelector('article')!.closest('[data-nosnippet]'), name).toBeNull();
        expect(parsed.querySelector('article [data-nosnippet]'), name).toBeNull();
      }
    }
  });
  it('keeps content, the canonical and the graph available before JS', () => {
    for (const page of pages) {
      const file = files[page.path === '/' ? 'index.html' : page.path.slice(1) + '.html'];
      const parsed = new DOMParser().parseFromString(file, 'text/html');
      expect(parsed.documentElement.lang).toBe('ar');
      expect(parsed.title).toBe(page.title);
      expect(parsed.querySelector('h1')?.textContent).toBe(page.heading);
      expect(parsed.querySelectorAll('link[rel=canonical]')).toHaveLength(1);
      expect(parsed.querySelector('link[rel=canonical]')?.getAttribute('href')).toBe(
        SITE + page.path,
      );
      expect(parsed.querySelectorAll('script[type="application/ld+json"]')).toHaveLength(1);
      const schema = JSON.parse(
        parsed.querySelector('script[type="application/ld+json"]')!.textContent!,
      );
      expect(schema.url).toBe(SITE + page.path);
      expect(schema['@type'] === 'Service').toBe(Boolean(page.service));
      const document = schema.mainEntityOfPage ?? schema;
      expect(document.isPartOf).toMatchObject({
        '@type': 'WebSite',
        name: 'بأمرك',
        publisher: { '@type': 'Organization', sameAs: socialProfiles.map((item) => item.href) },
      });
      if (page.path !== '/')
        expect(document.breadcrumb.itemListElement.at(-1).item).toBe(schema.url);
    }
  });
  it('uses the same paths in both languages and links every city pair to a published service guide', () => {
    const arabic = localPages(true);
    expect(arabic.map((p) => p.path)).toEqual(localPages(false).map((p) => p.path));
    expect(arabic.filter((p) => p.service)).toHaveLength(6);
    for (const page of arabic.filter((p) => p.service)) {
      expect(files['services/' + page.category + '.html']).toBeDefined();
      expect(JSON.parse(searchHead(page, true, SITE).json).areaServed.name).toBe(page.city);
    }
  });
  it('identifies the Syrian brand and matches the home search snippet to its share preview', () => {
    const home = new DOMParser().parseFromString(files['index.html'], 'text/html');
    const snippet = home.querySelector('meta[name=description]')?.getAttribute('content');
    expect(home.title).toMatch(/بأمرك BAmrak.*خدمات منزلية.*سوريا/u);
    expect(snippet).toMatch(/دمشق.*حلب.*قارن/u);
    expect(home.querySelector('meta[property="og:description"]')?.getAttribute('content')).toBe(
      snippet,
    );
    expect(home.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      home.title,
    );
  });
  it('escapes metadata and rejects stale templates', () => {
    const page = {
      ...pages[0],
      title: '<a> & "',
      description: '</script><script>malicious()</script>',
    };
    const html = publicHtml(template, page, SITE);
    expect(html).not.toContain('<script>malicious()');
    expect(html).toContain('&lt;a&gt; &amp; &quot;');
    expect(JSON.parse(searchHead(page, true, SITE).json).description).toBe(page.description);
    expect(() => publicHtml('', page, SITE)).toThrow('template');
  });
});

it('publishes the two app guides and all campaign destinations with the correct discovery links', () => {
  const paths = pages.map((page) => page.path);
  expect(paths).toEqual(expect.arrayContaining([...ORGANIC_TARGETS]));
  for (const role of ['customer', 'professional']) {
    expect(files['index.html']).toContain('href="/apps/' + role + '"');
    expect(files['apps/' + role + '.html']).toContain('href="' + SITE + '/apps/' + role + '"');
  }
  for (const name of ['guides', 'professionals']) {
    expect(files['robots.txt']).toContain('Sitemap: ' + SITE + '/sitemap-' + name + '.xml');
  }
});
it('preloads responsive candidates only at home and guards phone transfer sizes', () => {
  const preload = new DOMParser()
    .parseFromString(files['index.html'], 'text/html')
    .querySelector('link[as=image]');
  expect(preload?.getAttribute('imagesrcset')).toBe(heroSrcSet);
  expect(preload?.getAttribute('imagesizes')).toBe(heroSizes);
  for (const [name, html] of Object.entries(files))
    if (name !== 'index.html') expect(html).not.toContain('imagesrcset=');
  for (const [width, limit] of [
    [320, 35000],
    [512, 75000],
  ]) {
    expect(readFileSync('public/bamrak/villa-' + width + '.webp').length).toBeLessThan(limit);
  }
});
