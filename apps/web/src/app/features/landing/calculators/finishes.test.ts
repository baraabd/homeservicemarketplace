import { describe, expect, it } from 'vitest';
import { finishes } from './finishes';
import { defaults, evaluate, type Values } from './model';

function estimate(slug: string, changes: Values) {
  const tool = finishes.find((item) => item.slug === slug);
  if (!tool) throw new Error('Missing calculator ' + slug);
  return evaluate(tool, { ...defaults(tool), ...changes });
}

function check(slug: string, changes: Values, expected: number[]) {
  const { metrics, error } = estimate(slug, changes);
  expect(error).toBeNull();
  expect(metrics).toHaveLength(expected.length);
  expected.forEach((value, i) => expect(metrics[i].value).toBeCloseTo(value, 8));
}

describe('finishing and furnishing estimates', () => {
  it('omits optional costs until the user enters a price', () => {
    for (const spec of finishes.filter((s) => s.slug !== 'renovation')) {
      const { error, metrics } = evaluate(spec, defaults(spec));
      expect(error, spec.slug).toBeNull();
      expect(
        metrics.some((item) => item.unit[1] === 'SYP'),
        spec.slug,
      ).toBe(false);
    }
  });

  it('deducts openings before applying coats and charges for whole cans', () => {
    check('paint', { area: 36.4, openings: 2.5, canPrice: 125 }, [6.78, 2, 33.9, 250]);
    check(
      'paint',
      { area: 1000.1, openings: 1000, coats: 1, coverage: 1, canSize: 0.1 },
      [0.1, 1, 0.1],
    );
  });

  it('prices complete boxes in SYP while preserving exact tile counts', () => {
    check('tiles', { boxPrice: 1_250_000 }, [16, 62, 64, 20_000_000]);
    check('tiles', { area: 0.29, length: 10, width: 10, waste: 0, perBox: 3 }, [10, 29, 30]);
  });

  it('rounds each wallpaper strip to a repeat before counting full strips per roll', () => {
    const wall = { width: 425, rollLength: 9, rollPrice: 120 };
    check('wallpaper', wall, [3, 9, 3, 360]);
    check('wallpaper', { ...wall, repeat: 64 }, [5, 9, 2, 600]);
  });

  it('includes both faces and the cutting allowance before rounding to full sheets', () => {
    check('drywall', { area: 12.96, layers: 2, sheetPrice: 250 }, [10, 28.512, 2.88, 2500]);
    check('drywall', { area: 5.76, waste: 0 }, [2, 5.76, 2.88]);
  });

  it('applies contingency to the sum of rates and fixed expenses just once', () => {
    check(
      'renovation',
      { area: 83.5, materials: 100, labour: 50, extras: 475, contingency: 7.5 },
      [13_975, 8350, 4175, 975],
    );
  });

  it('uses the nominal block face and handles exact decimal deductions', () => {
    check('masonry', { openings: 3, blockPrice: 10 }, [158, 12, 150, 1580]);
    check('masonry', { length: 4.7, height: 3, openings: 14.02, waste: 0 }, [1, 0.08, 1]);
  });

  it('buys an extra parquet pack only when the target exceeds the pack boundary', () => {
    check('parquet', { packPrice: 73.1 }, [15, 33, 33, 1096.5]);
    check('parquet', { area: 30.01 }, [16, 33.011, 35.2]);
  });

  it('converts cm to m² for glass and to linear metres for all edges', () => {
    check('glass', { width: 75, height: 120, count: 3, areaPrice: 100 }, [2.7, 0.9, 11.7, 270]);
  });

  it('allows wrapping on both edges and charges for a partially used last row', () => {
    check('upholstery', { seats: 5, fabricWidth: 130, fabricPrice: 100 }, [1.95, 2, 3, 195]);
  });

  it('adds curtain hems to every full drop after accounting for fullness', () => {
    check('curtains', { fabricPrice: 100 }, [11.2, 4, 280, 1120]);
    check('curtains', { track: 300, fullness: 1.4 }, [8.4, 3, 280]);
  });

  it.each<[string, Values]>([
    ['paint', { area: 15, openings: 15 }],
    ['paint', { coverage: 0 }],
    ['tiles', { perBox: 2.5 }],
    ['wallpaper', { repeat: 64, rollLength: 3 }],
    ['drywall', { layers: 1.5 }],
    ['renovation', { materials: 0, labour: 0, extras: 0 }],
    ['masonry', { length: 0.7, height: 0.1, openings: 0.07 }],
    ['parquet', { packArea: 0 }],
    ['glass', { count: 0 }],
    ['upholstery', { fabricWidth: 64.99 }],
    ['curtains', { fullness: 0.5 }],
  ])('reports unusable %s inputs in both languages and returns no quantities', (slug, values) => {
    const { metrics, error } = estimate(slug, values);
    expect(metrics).toEqual([]);
    expect(error?.[0]).toMatch(/\p{Script=Arabic}/u);
    expect(error?.[1]).toMatch(/[a-z]/i);
  });
});
