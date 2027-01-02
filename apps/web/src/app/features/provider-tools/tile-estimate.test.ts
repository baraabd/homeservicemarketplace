import { describe, expect, it } from 'vitest';
import { estimateTiles, type TileInputs } from './tile-estimate';

const room: TileInputs = {
  area: '20',
  waste: '10',
  length: '60',
  width: '60',
  perBox: '4',
  boxPrice: '180000',
};

describe('area-based tile estimates', () => {
  it('rounds up tiles and whole boxes separately and charges for the boxes', () => {
    expect(estimateTiles(room).result).toEqual({
      tiles: 62,
      boxes: 16,
      packedTiles: 64,
      cost: 2_880_000n,
    });
  });

  it('handles Arabic and Persian numerals and decimal separators without an extra tile on exact multiples', () => {
    const estimate = estimateTiles({
      area: '۰٫۲۹',
      length: '١٠',
      width: '10,0',
      waste: '٠',
      perBox: '٣',
      boxPrice: '٥٥٠٠٠',
    });
    expect(estimate.result).toEqual({ tiles: 29, boxes: 10, packedTiles: 30, cost: 550_000n });
  });

  it('preserves the exact total beyond Number.MAX_SAFE_INTEGER', () => {
    const result = estimateTiles({
      area: '100000',
      waste: '100',
      length: '1',
      width: '1',
      perBox: '1',
      boxPrice: '999999999',
    }).result;
    expect(result?.cost).toBe(1_999_999_998_000_000_000n);
  });

  it('keeps an omitted price distinct from free tiles', () => {
    expect(estimateTiles({ ...room, boxPrice: '' }).result?.cost).toBeNull();
    expect(estimateTiles({ ...room, boxPrice: '0' }).result?.cost).toBe(0n);
  });

  it.each([
    ['area', '0'],
    ['width', '-0.1'],
    ['length', '3.555'],
    ['perBox', '2.5'],
    ['waste', '101'],
    ['boxPrice', '1e9'],
    ['boxPrice', '0.55'],
    ['boxPrice', '-4'],
    ['width', 'Infinity'],
    ['area', ''],
  ])('rejects invalid %s value %s', (field, invalid) => {
    expect(estimateTiles({ ...room, [field]: invalid })).toEqual({
      invalid: [field],
      result: null,
    });
  });
});
