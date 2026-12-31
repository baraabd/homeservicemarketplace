import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARTICLE_CATEGORIES,
  ARTICLE_LIMITS,
  ARTICLE_SLUG,
  guideArt,
  guidePictureAfter,
  guideSource,
} from '@homeservicemarketplace/contracts';
import { syrianGuides } from './syrian-guides';

describe('Syria editorial collection', () => {
  it('includes 30 distinct articles, 33 sources and 60 separate illustrations', () => {
    expect(syrianGuides).toHaveLength(30);
    for (const field of ['slug', 'title', 'body'] as const) {
      expect(new Set(syrianGuides.map((guide) => guide[field])).size).toBe(30);
    }

    const pictures = new Set<string>();
    const citations = new Set<string>();
    for (const guide of syrianGuides) {
      expect(guide.slug).toMatch(ARTICLE_SLUG);
      expect(ARTICLE_CATEGORIES).toContain(guide.category);
      expect(guide.sponsor).toBeUndefined();
      for (const field of ['slug', 'title', 'summary', 'body'] as const) {
        expect(guide[field].trim()).toBe(guide[field]);
        expect(guide[field].length).toBeGreaterThan(0);
        expect(guide[field].length).toBeLessThanOrEqual(ARTICLE_LIMITS[field]);
      }

      const blocks = guide.body.split(/\n\s*\n/u);
      const sources = blocks.filter((block) => block.startsWith('https://'));
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) {
        expect(guideSource(source)).toBe(source);
        citations.add(source);
      }
      const position = guidePictureAfter(blocks);
      expect(position).toBeGreaterThan(0);
      expect(position).toBeLessThan(blocks.indexOf(sources[0]));
      expect(blocks[position - 1]).not.toMatch(/^## /u);

      const art = guideArt(guide.slug);
      expect(art?.coverAlt).toBeTruthy();
      expect(art?.insideAlt).toBeTruthy();
      expect(art?.caption).toContain('رسم توضيحي');
      if (!art) throw new Error(guide.slug);
      for (const path of [art.cover, art.inside]) {
        expect(path).toMatch(/^\/bamrak\/journal\/[a-z0-9-]+\.webp$/u);
        const bytes = readFileSync(resolve('public', path.slice(1)));
        expect(bytes.toString('ascii', 8, 12)).toBe('WEBP');
        pictures.add(bytes.toString('base64'));
      }
    }
    expect(pictures.size).toBe(60);
    expect(citations.size).toBe(33);
  });

  it('ignores unknown keys and rejects links outside the article sources', () => {
    for (const slug of ['constructor', '__proto__', '../photo', 'old-article']) {
      expect(guideArt(slug)).toBeUndefined();
    }
    expect(guidePictureAfter(['تمهيد', '## المصدر', 'https://sana.sy/locals/2553528/'])).toBe(0);
    for (const url of [
      'https://sana.sy/locals/2553528/?tracker=1',
      'https://sana.sy@other.example/locals/2553528/',
      'https://sana.sy/../2553528/',
      'https://www.undp.org/syria/press-releases/x#track',
      'javascript:alert(1)',
    ])
      expect(guideSource(url)).toBeUndefined();
  });
});
