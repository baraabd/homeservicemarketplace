import type { ReactNode } from 'react';
import { point } from 'leaflet';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const map = vi.hoisted(() => ({
  stop: vi.fn(),
  flyTo: vi.fn(),
  setView: vi.fn(),
  getZoom: vi.fn(() => 15),
  getCenter: () => [36.2012, 37.1612],
  getSize: () => ({ x: 400, y: 250 }),
  project: vi.fn(),
  unproject: vi.fn(),
  invalidateSize: vi.fn(),
  getContainer: () => document.createElement('div'),
}));

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Marker: ({ position }: { position: [number, number] }) => (
    <div data-testid="location-pin" data-position={JSON.stringify(position)} />
  ),
  TileLayer: () => null,
  useMap: () => map,
}));

import { LocationMap } from './LocationMap';

beforeEach(() => {
  vi.clearAllMocks();
  map.getZoom.mockReturnValue(15);
  map.project.mockReturnValue(point(0, 0));
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LocationMap coordinate capture', () => {
  it('moves the viewport and pin from the fallback to captured GPS coordinates', () => {
    const { rerender } = render(
      <LocationMap lat={null} lng={null} centerFallback={[36.2012, 37.1612]} />,
    );
    expect(map.flyTo).not.toHaveBeenCalled();
    rerender(<LocationMap lat={57.7089} lng={11.9746} centerFallback={[36.2012, 37.1612]} />);
    expect(map.flyTo).toHaveBeenCalledWith([57.7089, 11.9746], 15, {
      animate: true,
      duration: 1,
    });
    expect(screen.getByTestId('location-pin')).toHaveAttribute(
      'data-position',
      JSON.stringify([57.7089, 11.9746]),
    );
    expect(map.stop).toHaveBeenCalledTimes(1);
  });

  it('respects reduced motion while still revealing the captured pin', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    const { rerender } = render(<LocationMap lat={36.2} lng={37.16} />);
    rerender(<LocationMap lat={57.7} lng={11.97} />);
    expect(map.setView).toHaveBeenCalledWith([57.7, 11.97], 15, { animate: false });
    expect(map.flyTo).not.toHaveBeenCalled();
  });

  it('does not re-center after unrelated renders so manual panning remains possible', () => {
    const { rerender } = render(<LocationMap lat={36.2} lng={37.16} />);
    rerender(<LocationMap lat={36.2} lng={37.16} ariaLabel="Service location" />);
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.setView).not.toHaveBeenCalled();
  });

  it('re-centers an explicit GPS recapture even when its coordinates have not changed', () => {
    const { rerender } = render(<LocationMap lat={57.7} lng={11.97} centerRequestId={1} />);
    rerender(<LocationMap lat={57.7} lng={11.97} centerRequestId={2} />);
    expect(map.setView).toHaveBeenCalledWith([57.7, 11.97], 15, { animate: false });
    expect(map.flyTo).not.toHaveBeenCalled();
  });

  it('limits a long GPS flight to the final viewport in the direction of travel', () => {
    map.project.mockReturnValueOnce(point(3000, 4000)).mockReturnValueOnce(point(0, 0));
    map.unproject.mockReturnValueOnce([57.71, 11.96]);
    const { rerender } = render(<LocationMap lat={36.2} lng={37.16} />);
    rerender(<LocationMap lat={57.7} lng={11.97} />);
    expect(map.unproject).toHaveBeenCalledWith(point(2760, 3680), 15);
    expect(map.setView).toHaveBeenCalledWith([57.71, 11.96], 15, { animate: false });
    expect(map.flyTo).toHaveBeenCalledWith([57.7, 11.97], 15, { animate: true, duration: 1 });
    expect(map.setView).toHaveBeenCalledBefore(map.flyTo);
  });

  it('keeps a closer zoom and cancels the previous flight without touching a removed map', () => {
    map.getZoom.mockReturnValue(18);
    const { rerender, unmount } = render(<LocationMap lat={36.2} lng={37.16} />);
    rerender(<LocationMap lat={57.7} lng={11.97} />);
    rerender(<LocationMap lat={57.71} lng={11.98} />);
    expect(map.flyTo).toHaveBeenLastCalledWith([57.71, 11.98], 18, {
      animate: true,
      duration: 1,
    });
    expect(map.stop).toHaveBeenCalledTimes(2);
    unmount();
    expect(map.stop).toHaveBeenCalledTimes(2);
  });

  it('continues to show a placeholder until a coordinate or fallback exists', () => {
    const { rerender } = render(<LocationMap lat={null} lng={null} />);
    expect(screen.getByRole('img', { name: 'Map preview unavailable' })).toBeVisible();
    expect(screen.queryByTestId('location-pin')).toBeNull();
    rerender(<LocationMap lat={57.7} lng={11.97} />);
    expect(screen.getByTestId('location-pin')).toHaveAttribute('data-position', '[57.7,11.97]');
    expect(map.flyTo).not.toHaveBeenCalled();
  });
});
