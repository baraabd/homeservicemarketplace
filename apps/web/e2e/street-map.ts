import { expect, type Locator } from '@playwright/test';

/** Check the built stylesheet and SVG reference, not just the React props. */
export async function expectStreetMap(map: Locator) {
  const tile = map.locator('.leaflet-tile-loaded').first();
  await expect(tile).toBeVisible();
  await expect(tile).toHaveAttribute(
    'src',
    /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/,
  );
  const palette = await map.locator('svg filter').getAttribute('id');
  expect(palette).toBeTruthy();
  await expect(tile).toHaveCSS('filter', `url("#${palette}")`);
  await expect(map.locator('.leaflet-marker-pane')).toHaveCSS('filter', 'none');
  const credit = map.getByRole('link', { name: 'OpenStreetMap' });
  await expect(credit).toBeVisible();
  await expect(credit).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
}
