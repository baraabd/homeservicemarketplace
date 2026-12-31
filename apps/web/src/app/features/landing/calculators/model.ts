import type { SERVICE_SPECIALTIES } from '@homeservicemarketplace/contracts';
import { normalizeDecimalDigits } from '../../../../lib/normalize-decimal-digits';

export type Text = readonly [ar: string, en: string];
export const groupNames = {
  finishes: ['الإكساء والتشطيب', 'Finishing'],
  energy: ['الكهرباء والطاقة', 'Energy'],
  furnishing: ['الأثاث والتجهيز', 'Furnishing'],
  care: ['المياه والعناية', 'Water & care'],
} as const;
export type Group = keyof typeof groupNames;

export const field = (
  label: Text,
  unit: Text,
  initial: number,
  min: number,
  max: number,
  integer = false,
) => ({ label, unit, initial, min, max, integer, optional: false });
export type Field = ReturnType<typeof field>;

export const optionalPrice = (label: Text, unit: Text, max: number): Field => ({
  ...field([label[0] + ' (اختياري)', label[1] + ' (optional)'], unit, 0, 0, max),
  optional: true,
});

export const metric = (label: Text, value: number, unit: Text, precision = 2) => ({
  label,
  value,
  unit,
  precision,
});
export type Metric = ReturnType<typeof metric>;
export type Values = Record<string, number>;

export interface Calculator<K extends string = string> {
  slug: string;
  group: Group;
  service: (typeof SERVICE_SPECIALTIES)[number]['slug'];
  title: Text;
  description: Text;
  method: Text;
  tip: Text;
  fields: Record<K, Field>;
  validate?(values: Record<K, number>): { field: NoInfer<K>; message: Text } | null;
  calculate(values: Record<K, number>): Metric[];
}

// Infer formula arguments from each tool's fields, before collecting unlike tools together.
export function define<K extends string>(spec: Calculator<K>): Calculator {
  return spec;
}

export function defaults(spec: Calculator): Values {
  return Object.fromEntries(Object.entries(spec.fields).map(([key, f]) => [key, f.initial]));
}

export function parseInput(raw: string, f: Field): number {
  const clean = normalizeDecimalDigits(raw.trim()).replace(/[٫,]/u, '.');
  if (clean === '' && f.optional) return 0;
  if (!(f.integer ? /^\d+$/u : /^(?:\d+|\d*\.\d{1,2})$/u).test(clean)) return NaN;
  return Number(clean);
}

export function validField(f: Field, n: number) {
  return (
    Number.isFinite(n) &&
    n >= f.min &&
    n <= f.max &&
    (f.integer ? Number.isInteger(n) : Number(n.toFixed(2)) === n)
  );
}

export function evaluate(
  spec: Calculator,
  values: Values,
): { error: Text | null; invalidField?: string; metrics: Metric[] } {
  const invalid = Object.entries(spec.fields).some(([key, f]) => !validField(f, values[key]));
  if (invalid)
    return {
      error: ['راجع الحقول المحددة لإكمال التقدير.', 'Check the highlighted fields.'],
      metrics: [],
    };
  const error = spec.validate?.(values);
  if (error) return { error: error.message, invalidField: error.field, metrics: [] };
  const metrics = spec.calculate(values);
  if (
    !metrics.length ||
    metrics.some(
      ({ value }) => !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER,
    )
  ) {
    return {
      error: [
        'تعذّر حساب النتيجة بهذه القيم. تحقّق من القياسات.',
        'Check the measurements to get an estimate.',
      ],
      metrics: [],
    };
  }
  return { error: null, metrics };
}
