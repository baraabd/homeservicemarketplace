import { guideTopicLinks } from '@homeservicemarketplace/contracts';
import { describe, expect, it } from 'vitest';
import { publicPages } from '../../../../search-build';
import { localPages } from '../landing/local/content';
import { aleppoAcGuide } from './aleppo-ac-guide';
import { syrianGuides } from './syrian-guides';

describe('Guide discovery from public pages', () => {
  it('keeps contextual links for the entire collection on real city or service pages with a link back', () => {
    const pages = new Map(publicPages().map((page) => [page.path, page]));
    for (const { slug } of [aleppoAcGuide, ...syrianGuides]) {
      const topics = guideTopicLinks(slug);
      expect(topics.length, slug).toBeGreaterThan(0);
      expect(new Set(topics.map(({ href }) => href)).size).toBe(topics.length);
      for (const { href, label } of topics) {
        expect(label.trim()).toBeTruthy();
        expect(href).toMatch(/^\/(cities|services)\//u);
        expect(pages.get(href)?.links, href).toContainEqual(
          expect.objectContaining({ href: '/guides' }),
        );
      }
    }
  });

  it('keeps one journal link per city page in each language', () => {
    for (const ar of [true, false]) {
      for (const page of localPages(ar)) {
        const links = page.links.filter(({ href }) => href === '/guides');
        expect(links).toHaveLength(1);
        expect(links[0].label).toContain(ar ? 'مقالات' : 'articles');
      }
    }
  });

  it('does not infer destinations from arbitrary or inherited keys', () => {
    for (const slug of ['constructor', '__proto__', 'aleppo-other', '../damascus', 'electricity']) {
      expect(guideTopicLinks(slug)).toEqual([]);
    }
  });
});
