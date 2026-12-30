import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { publicPages, searchAssets, publicHtml } from '../../../../search-build';
import { SITE, searchHead, socialProfiles } from './search-identity';
import { localPages } from './local/content';

const template = readFileSync('index.html', 'utf8');
const files = searchAssets(template);
const pages = publicPages();

describe('BAmrak static search documents', () => {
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
  it('keeps content, the canonical, the graph and recovery controls available before JS', () => {
    for (const page of pages) {
      const file = files[page.path === '/' ? 'index.html' : page.path.slice(1) + '.html'];
      const parsed = new DOMParser().parseFromString(file, 'text/html');
      expect(parsed.documentElement.lang).toBe('ar');
      expect(parsed.title).toBe(page.title);
      expect(parsed.querySelector('h1')?.textContent).toBe(page.heading);
      expect(parsed.querySelector('#startup-retry')).toBeTruthy();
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
