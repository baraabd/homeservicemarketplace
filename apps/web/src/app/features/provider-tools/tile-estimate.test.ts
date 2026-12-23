import { describe, expect, it } from 'vitest';
import { estimateTiles, type TileInputs } from './tile-estimate';

const room: TileInputs = {
  area: '20',
  waste: '10',
  length: '60',
  width: '60',
  perBox: '4',
  boxPrice: '18',
};

describe('area-based tile estimates', () => {
  it('rounds up tiles and whole boxes separately and charges for the boxes', () => {
    expect(estimateTiles(room).result).toEqual({
      tiles: 62,
      boxes: 16,
      packedTiles: 64,
      cost: 288,
    });
  });

  it('handles Arabic and Persian numerals and decimal separators without an extra tile on exact multiples', () => {
    const estimate = estimateTiles({
      area: '۰٫۲۹',
      length: '١٠',
      width: '10,0',
      waste: '٠',
      perBox: '٣',
      boxPrice: '٠٫٥٥',
    });
    expect(estimate.result).toEqual({ tiles: 29, boxes: 10, packedTiles: 30, cost: 5.5 });
  });

  it('keeps an omitted price distinct from free tiles', () => {
    expect(estimateTiles({ ...room, boxPrice: '' }).result?.cost).toBeNull();
    expect(estimateTiles({ ...room, boxPrice: '0' }).result?.cost).toBe(0);
  });

  it.each([
    ['area', '0'],
    ['width', '-0.1'],
    ['length', '3.555'],
    ['perBox', '2.5'],
    ['waste', '101'],
    ['boxPrice', '1e9'],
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
