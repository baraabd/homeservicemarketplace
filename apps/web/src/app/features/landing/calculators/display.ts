import { type Calculator, type Metric, type Values } from './model';

export function quantity(value: number, precision: number, ar: boolean) {
  const format = (amount: number) =>
    amount.toLocaleString(ar ? 'ar-SY' : 'en', {
      maximumFractionDigits: precision,
    });
  const increment = 10 ** -precision;
  return value > 0 && value < increment ? '< ' + format(increment) : format(value);
}

/** Keep the request a plain, editable, locally generated description. */
export function estimateNotes(spec: Calculator, values: Values, metrics: Metric[], ar: boolean) {
  if (!metrics.length) return '';
  const i = ar ? 0 : 1;
  const inputs = Object.entries(spec.fields)
    .filter(([key, f]) => !(values[key] === 0 && f.optional))
    .map(([key, f]) => [f.label[i], quantity(values[key], 2, ar), f.unit[i]].join(' '));
  const results = metrics.map((m) =>
    [m.label[i], quantity(m.value, m.precision, ar), m.unit[i]].join(' '),
  );
  return [
    (ar ? 'أطلب عرضًا بناءً على تقدير ' : 'Please quote based on this estimate for ') +
      spec.title[i] +
      '.',
    inputs.join(ar ? '، ' : ', '),
    results.join(ar ? '، ' : ', '),
  ].join('\n');
}
