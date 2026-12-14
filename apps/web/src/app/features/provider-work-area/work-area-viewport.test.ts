import { describe, expect, it } from 'vitest';
import {
  WORK_AREA_CITIES_FIXTURE,
  WORK_AREA_MARKETS_FIXTURE,
} from '../../../test-support/work-area-fixtures';
import { catalogExtent, cityCenter, outsideMarket } from './work-area-viewport';

const bounds = WORK_AREA_MARKETS_FIXTURE.find((market) => market.countryCode === 'SY')!.bounds;
const [aleppo, damascus] = WORK_AREA_CITIES_FIXTURE.SY;

describe('camera geography', () => {
  it('uses the catalog coordinates and accepts valid zeros', () => {
    expect(cityCenter(aleppo, bounds)).toEqual({ lat: aleppo.lat, lng: aleppo.lng });
    expect(cityCenter({ lat: 0, lng: 0 })).toEqual({ lat: 0, lng: 0 });
  });

  it.each([
    { lat: null, lng: 37 },
    { lat: 30, lng: null },
    { lat: 34, lng: Number.NaN },
    { lat: 91, lng: 37 },
    { lat: -32, lng: 190 },
  ])('does not turn a bad catalog pair into a camera destination: %o', (point) => {
    expect(cityCenter(point)).toBeNull();
    expect(catalogExtent([{ ...aleppo, ...point }])).toBeNull();
  });

  it('does not zoom to an out-of-country catalog point', () => {
    expect(cityCenter(WORK_AREA_CITIES_FIXTURE.SA[0], bounds)).toBeNull();
  });

  it('derives a viewport from available cities without making it an acceptance boundary', () => {
    expect(catalogExtent([aleppo, damascus, { ...aleppo, lat: null, lng: 50 }])).toEqual({
      south: damascus.lat,
      west: damascus.lng,
      north: aleppo.lat,
      east: aleppo.lng,
    });
    expect(catalogExtent([])).toBeNull();
    expect(outsideMarket({ lat: 33, lng: 39 }, null)).toBe(false);
  });
});
