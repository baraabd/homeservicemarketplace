import { PUBLIC_MARKETING_PAGES } from '@homeservicemarketplace/contracts';
import { trackingPage } from '../../../../lib/tracking/attribution';
import { describe, expect, it } from 'vitest';
import { calculatorGuide, calculators, toolsGuide } from './catalog';
import { estimateNotes, quantity } from './display';
import { defaults, evaluate, field, parseInput, validField } from './model';
import { hasGuide, serviceGuide } from '../service-guides';
import { searchHead, SITE } from '../search-identity';

describe('household calculator registry', () => {
  it('links each unique bilingual utility from the directory and its service and back', () => {
    expect(calculators).toHaveLength(20);
    const tracked = PUBLIC_MARKETING_PAGES.filter((path) => path.startsWith('/tools/'));
    expect(tracked.slice().sort()).toEqual(calculators.map((item) => '/tools/' + item.slug).sort());
    expect(trackingPage('/tools/paint')).toEqual({
      path: '/tools/paint',
      page_group: 'other',
      title: 'Home calculators',
    });
    expect(trackingPage('/tools/private-input').path).toBe('/other');
    for (const ar of [true, false]) {
      const pages = calculators.map((spec) => calculatorGuide(spec, ar));
      for (const key of ['path', 'title', 'description'] as const) {
        expect(new Set(pages.map((page) => page[key])).size).toBe(20);
      }
      expect(toolsGuide(ar).links.map(({ href }) => href)).toEqual(pages.map(({ path }) => path));
      for (const [index, page] of pages.entries()) {
        const { service, slug } = calculators[index];
        expect(hasGuide(service)).toBe(true);
        const guide = serviceGuide(service, service, ar);
        expect(guide.links.some((link) => link.href === page.path)).toBe(true);
        expect(page.links.some((link) => link.href === guide.path)).toBe(true);
        expect(page.path).toBe('/tools/' + slug);
        expect(page.sections).toHaveLength(2);
        const graph = JSON.parse(searchHead(page, ar, SITE).json);
        expect(graph.mainEntity).toMatchObject({
          '@type': 'WebApplication',
          url: SITE + page.path,
        });
        expect(graph.breadcrumb.itemListElement[1].item).toBe(SITE + '/tools');
      }
    }
  });

  it.each(calculators)(
    'validates all inputs and generates short editable notes for $slug',
    (spec) => {
      const values = defaults(spec);
      const { metrics, error } = evaluate(spec, values);
      expect(error).toBeNull();
      expect(metrics.length).toBeGreaterThanOrEqual(2);
      for (const ar of [true, false]) {
        const notes = estimateNotes(spec, values, metrics, ar);
        expect(notes).toContain(spec.title[ar ? 0 : 1]);
        expect(notes).toContain(metrics[0].label[ar ? 0 : 1]);
        expect(notes.length).toBeLessThan(2000);
        expect(notes).not.toMatch(/NaN|undefined|Infinity/);
      }
      for (const [key, f] of Object.entries(spec.fields)) {
        expect(validField(f, parseInput('', f))).toBe(f.optional);
        for (const n of [NaN, Infinity, f.max + 1, f.min - 1, f.integer ? 1.5 : 1.001]) {
          const result = evaluate(spec, { ...values, [key]: n });
          expect(result.error).not.toBeNull();
          expect(result.metrics).toEqual([]);
        }
      }
    },
  );
  it('identifies the field that conflicts with the wall area', () => {
    const paint = calculators.find((spec) => spec.slug === 'paint')!;
    expect(evaluate(paint, { ...defaults(paint), area: 13, openings: 13 })).toMatchObject({
      invalidField: 'openings',
      metrics: [],
    });
  });
  it('handles localized decimals and rejects ambiguous or malformed values', () => {
    const length = field(['طول', 'Length'], ['م', 'm'], 2, 0.01, 1000);
    for (const input of [' ٤٢٫٥ ', '۴۲,۵', '42.50']) expect(parseInput(input, length)).toBe(42.5);
    for (const input of ['1,000', '-3', '1.2.3', '1e2', '٢٣٤سم', '', 'Infinity']) {
      expect(parseInput(input, length)).toBeNaN();
    }
    expect(quantity(0.0001, 2, false)).toBe('< 0.01');
  });
});
