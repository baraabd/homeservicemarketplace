import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LocationMapProps } from '../../../components/ds/LocationMap';
import { ReviewDossier } from '../components/ReviewDossier';
import { reviewFixture, snapshot } from './fixtures';

vi.mock('../../../../lib/use-service-categories', () => ({
  useEquipmentCatalog: () => ({ data: [] }),
}));
vi.mock('../components/ReviewHistory', () => ({ ReviewHistory: () => null }));
vi.mock('../../../components/ds/LocationMap', () => ({
  LocationMap: ({ lat, lng, onCoordsChange, ariaLabel }: LocationMapProps) => (
    <div data-testid="map" aria-label={ariaLabel} data-editable={!!onCoordsChange}>
      {`${lat},${lng}`}
    </div>
  ),
}));

function dossier(area: Partial<ReturnType<typeof snapshot>['workArea']>, submitted = true) {
  const saved = snapshot();
  return (
    <ReviewDossier
      review={reviewFixture()}
      snapshot={{ ...saved, workArea: { ...saved.workArea, ...area } }}
      lang="ar"
      submittedSource={submitted}
      identity={null}
      categories={null}
      portfolio={null}
    />
  );
}

describe('administrator map previews', () => {
  it('only mounts the selected read-only pin and closes it when the source or coordinates change', async () => {
    const area = { lat: 0, lng: 0, workshopLat: 36.2, workshopLng: 37.16 };
    const view = render(dossier(area));
    const show = screen.getByRole('button', { name: 'عرض الخريطة — منطقة العمل' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('map')).toBeNull();
    fireEvent.click(show);
    const pin = await screen.findByTestId('map');
    expect(pin).toHaveTextContent('0,0');
    expect(pin).toHaveAttribute('data-editable', 'false');
    expect(show).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'إخفاء الخريطة — منطقة العمل' }));
    expect(screen.queryByTestId('map')).toBeNull();

    const workshop = 'عرض الخريطة — عنوان الورشة';
    fireEvent.click(screen.getByRole('button', { name: workshop }));
    expect(await screen.findByTestId('map')).toHaveTextContent('36.2,37.16');
    view.rerender(dossier(area, false));
    expect(screen.queryByTestId('map')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: workshop }));
    expect(await screen.findByTestId('map')).toHaveAttribute('data-editable', 'false');
    view.rerender(dossier({ ...area, workshopLng: 37.17 }, false));
    expect(screen.queryByTestId('map')).toBeNull();
  });

  it.each([
    [null, 36],
    [36, null],
    [86, 0],
    [0, -181],
    [Number.NaN, 0],
  ])('omits previews for missing or unprojectable coordinates (%s, %s)', (lat, lng) => {
    render(dossier({ lat, lng }));
    expect(screen.queryByRole('button', { name: /^عرض الخريطة/ })).toBeNull();
  });
});
