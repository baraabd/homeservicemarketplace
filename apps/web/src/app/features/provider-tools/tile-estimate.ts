import { normalizeDecimalDigits } from '../../../lib/normalize-decimal-digits';

export const tileFields = {
  area: { min: 0.01, max: 100_000, whole: false },
  waste: { min: 0, max: 100, whole: true },
  length: { min: 1, max: 1_000, whole: false },
  width: { min: 1, max: 1_000, whole: false },
  perBox: { min: 1, max: 10_000, whole: true },
  boxPrice: { min: 0, max: 9_999.99, whole: false },
} as const;

export type TileField = keyof typeof tileFields;
export type TileInputs = Record<TileField, string>;

export const emptyTileInputs: TileInputs = {
  area: '',
  waste: '10',
  length: '',
  width: '',
  perBox: '',
  boxPrice: '',
};

function parseField(field: TileField, raw: string): number | undefined {
  const { min, max, whole } = tileFields[field];
  const value = normalizeDecimalDigits(raw.trim()).replace(/[٫,]/u, '.');
  if (!(whole ? /^\d+$/u : /^(?:\d+|\d*\.\d{1,2})$/u).test(value)) return;
  const number = Number(value);
  if (number >= min && number <= max) return number;
}

/** Estimate by area, allowing for offcuts and whole-box purchases. */
export function estimateTiles(input: TileInputs) {
  const invalid: TileField[] = [];
  const read = (field: TileField) => {
    const value = parseField(field, input[field]);
    if (value === undefined) invalid.push(field);
    return value ?? 0;
  };
  const area = read('area');
  const waste = read('waste');
  const length = read('length');
  const width = read('width');
  const perBox = read('perBox');
  const boxPrice = input.boxPrice.trim() ? read('boxPrice') : null;
  if (invalid.length) return { invalid, result: null };

  // Integer arithmetic prevents rounding up an exact multiple by one tile.
  // Area is in 0.01 m², dimensions in 0.01 cm, and price in cents. The
  // field bounds keep all products below Number.MAX_SAFE_INTEGER.
  const hundredths = (n: number) => Math.round(n * 100);
  const tileArea = hundredths(length) * hundredths(width);
  const tiles = Math.ceil((hundredths(area) * 10_000 * (100 + waste)) / tileArea);
  const boxes = Math.ceil(tiles / perBox);
  const cost = boxPrice === null ? null : (boxes * hundredths(boxPrice)) / 100;
  return { invalid, result: { tiles, boxes, packedTiles: boxes * perBox, cost } };
}
