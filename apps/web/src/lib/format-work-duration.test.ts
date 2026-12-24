import { describe, expect, it } from 'vitest';
import { formatWorkDuration } from './format-work-duration';

describe('work duration for quotes', () => {
  it.each([
    [null, '', ''],
    [0, '', ''],
    [5, '5 min', '5 دقائق'],
    [30, '30 min', '30 دقيقة'],
    [60, '1 hour', 'ساعة'],
    [90, '90 min', '90 دقيقة'],
    [120, '2 hours', 'ساعتان'],
    [240, '4 hours', '4 ساعات'],
    [480, '8 hours', '8 ساعات'],
    [720, '12 hours', '12 ساعة'],
  ] as const)('keeps %s minutes accurate in both languages', (minutes, en, ar) => {
    expect(formatWorkDuration(minutes, 'en')).toBe(en);
    expect(formatWorkDuration(minutes, 'ar')).toBe(ar);
  });
});
