import { describe, expect, it } from 'vitest';
import { defaults, evaluate, type Values } from './model';
import { utilities } from './utilities';

function estimate(slug: string, changes: Values = {}) {
  const tool = utilities.find((item) => item.slug === slug);
  if (!tool) throw new Error('Missing calculator ' + slug);
  for (const key of Object.keys(changes)) expect(tool.fields).toHaveProperty(key);
  return evaluate(tool, { ...defaults(tool), ...changes });
}

function amounts(slug: string, changes?: Values) {
  const { error, metrics } = estimate(slug, changes);
  expect(error).toBeNull();
  return metrics.map((item) => item.value);
}

describe('Energy calculators', () => {
  it('rounds solar panels up only after accounting for losses', () => {
    // 3 kWp at five peak hours with 20% losses delivers 12 kWh.
    const data = { daily: 12, panelPower: 500, sun: 5, losses: 20, panelArea: 2 };
    expect(amounts('solar-panels', data)).toEqual([6, 3, 12, 12]);
    expect(amounts('solar-panels', { ...data, daily: 12.01 })).toEqual([7, 3.5, 14, 14]);
    expect(amounts('solar-panels', { ...data, daily: 0.1, panelPower: 200, losses: 90 })[0]).toBe(
      1,
    );
  });

  it('applies usable charge and inverter efficiency exactly once to bank energy', () => {
    const [runtime, rated, delivered] = amounts('battery-runtime', {
      voltage: 24,
      capacity: 100,
      usable: 50,
      efficiency: 90,
      load: 270,
    });
    expect([runtime, rated, delivered]).toEqual([4, 2.4, 1.08]);
  });

  it('computes simple payback from net annual savings and rejects non-positive savings', () => {
    const input = { installed: 12_000, monthly: 250, maintenance: 600 };
    expect(amounts('solar-payback', input)).toEqual([5, 3000, 2400]);
    for (const maintenance of [1.2, 1.21]) {
      const { error, metrics } = estimate('solar-payback', { monthly: 0.1, maintenance });
      expect(error?.[0]).toContain('التوفير السنوي');
      expect(error?.[1]).toContain('no payback');
      expect(metrics).toEqual([]);
    }
  });

  it('uses the entire selected period for appliances and only prices known rates', () => {
    const data = { count: 2, power: 750, hoursPerDay: 1.5, days: 28 };
    expect(amounts('appliance-cost', data)).toEqual([63, 2.25]);
    expect(amounts('appliance-cost', { ...data, price: 2.5 })).toEqual([63, 2.25, 157.5]);
  });

  it.each([
    [9.3, 5000],
    [13.93, 5000],
    [13.94, 6000],
    [24, 7000],
    [42, 12000],
    [66, 18000],
    [112, 23000],
    [150, 30000],
    [232.25, 34000],
  ])('looks up the ENERGY STAR band for %d square metres', (area, expected) => {
    expect(amounts('ac-capacity', { area, people: 1 })[0]).toBe(expected);
  });

  it('adds occupant load after correcting for sunlight and does not extrapolate room sizes', () => {
    expect(amounts('ac-capacity', { area: 24, people: 4 })).toEqual([8200, 7500, 8900]);
    expect(estimate('ac-capacity', { area: 9.29 }).metrics).toEqual([]);
    expect(estimate('ac-capacity', { area: 232.26 }).metrics).toEqual([]);
  });

  it('compares annual lighting demand at equal operating hours', () => {
    const data = { current: 60, led: 10, count: 5, hoursPerDay: 4 };
    expect(amounts('led-savings', { ...data, price: 2 })).toEqual([365, 438, 73, 730]);
    expect(estimate('led-savings', { ...data, led: 60 }).error).not.toBeNull();
    expect(estimate('led-savings', { ...data, led: 65 }).metrics).toEqual([]);
  });
});

describe('Water and care calculators', () => {
  it('applies reserve before rounding up the number of usable tanks', () => {
    const data = { people: 4, perPerson: 100, days: 2.5, reserve: 10, tank: 550 };
    expect(amounts('water-tank', data)).toEqual([1100, 400, 2, 1100]);
    expect(amounts('water-tank', { ...data, tank: 549 })).toEqual([1100, 400, 3, 1647]);
  });

  it('converts a timed millilitre sample into 30 days of intermittent losses at a cubic metre rate', () => {
    const data = { sample: 250, minutes: 5, hoursPerDay: 6 };
    expect(amounts('water-leak', data)).toEqual([540, 18]);
    expect(amounts('water-leak', { ...data, price: 100 })).toEqual([540, 18, 54]);
    expect(amounts('water-leak', { sample: 0 })).toEqual([0, 0]);
  });

  it('splits the visit duration between cleaners while keeping paid person-hours constant', () => {
    const data = { area: 80, pace: 20, extra: 30, rate: 100 };
    expect(amounts('cleaning', { ...data, team: 1 })).toEqual([4.5, 4.5, 450]);
    expect(amounts('cleaning', { ...data, team: 3 })).toEqual([1.5, 4.5, 450]);
  });

  it('divides net garden demand by efficiency and stops irrigation when rain covers it', () => {
    const data = { area: 40, depth: 25, rain: 5, efficiency: 80, sessions: 4, flow: 10 };
    expect(amounts('irrigation', data)).toEqual([250, 25, 1000]);
    expect(amounts('irrigation', { ...data, rain: 30 })).toEqual([0, 0, 0]);
    expect(estimate('irrigation', { ...data, flow: 0.01 }).metrics).toEqual([]);
  });
});

it.each(utilities)('$slug has a working example and validates its inputs', (spec) => {
  const example = defaults(spec);
  const { error, metrics } = evaluate(spec, example);
  expect(error).toBeNull();
  expect(metrics.length).toBeGreaterThanOrEqual(2);
  expect(metrics.length).toBeLessThanOrEqual(4);
  for (const [key, input] of Object.entries(spec.fields)) {
    const invalid = [
      input.min - 1,
      input.max + 1,
      NaN,
      input.initial + (input.integer ? 0.5 : 0.001),
    ];
    for (const value of invalid) {
      expect(evaluate(spec, { ...example, [key]: value }).metrics).toEqual([]);
    }
  }
});
