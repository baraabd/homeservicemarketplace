import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TechnicianTracking } from './TechnicianTracking';

const h = vi.hoisted(() => ({
  watch: vi.fn(),
  unwatch: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('../../../runtime/location', () => ({ watchTechnicianPosition: h.watch }));
vi.mock('../../../lib/api', () => ({ api: { get: h.get, post: h.post } }));
vi.mock('./LocationMap', () => ({
  LocationMap: ({ lat }: { lat: number }) => <div data-testid="map">{lat}</div>,
}));

const booking = { id: 'one', status: 'SCHEDULED' } as const;
const provider = <TechnicianTracking lang="en" viewer="provider" booking={booking} />;
const customer = <TechnicianTracking lang="ar" viewer="seeker" booking={booking} />;
const path = '/v1/provider/bookings/one/location';
const shareId = 'share';
const point = { lat: 36.2, lng: 37.1, accuracyMeters: 12 };
const fix = () => ({
  coords: { latitude: point.lat, longitude: point.lng, accuracy: point.accuracyMeters },
  timestamp: Date.now(),
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  h.watch.mockReturnValue(h.unwatch);
  h.post.mockResolvedValue({ data: { shareId } });
  h.get.mockResolvedValue({ data: { point: null, remainingMs: 0 } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Booking location', () => {
  it('only watches after consent, throttles fixes, and stops when the job starts', async () => {
    const view = render(provider);
    expect(h.watch).not.toHaveBeenCalled();
    click('Share my location with customer');
    const [notify] = h.watch.mock.calls[0];
    await act(async () => {
      notify(fix());
      notify(fix());
    });
    expect(h.post).toHaveBeenNthCalledWith(1, path + '/start', {}, expect.anything());
    expect(h.post).toHaveBeenNthCalledWith(2, path, { ...point, shareId }, expect.anything());
    expect(h.post).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toHaveTextContent('Sharing your live location');
    view.rerender(
      <TechnicianTracking
        lang="en"
        viewer="provider"
        booking={{ ...booking, status: 'IN_PROGRESS' }}
      />,
    );
    expect(h.unwatch).toHaveBeenCalledOnce();
    expect(h.post).toHaveBeenLastCalledWith(path + '/stop', { shareId }, expect.anything());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('stops immediately on hiding, and ignores a late permission result', async () => {
    render(provider);
    click('Share my location with customer');
    const [notify] = h.watch.mock.calls[0];
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await act(async () => {
      notify(fix());
    });
    expect(h.unwatch).toHaveBeenCalledOnce();
    expect(h.post).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Share my/ })).toBeVisible();
  });

  it('cancels the watch and displays recovery copy after a denied permission', () => {
    render(provider);
    click('Share my location with customer');
    act(() => {
      h.watch.mock.calls[0][1](new Error('denied'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Check location permission');
    expect(h.unwatch).toHaveBeenCalledOnce();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('never sends fixes after manual stop or across booking changes', async () => {
    const view = render(provider);
    click('Share my location with customer');
    const [notify] = h.watch.mock.calls[0];
    click('Stop sharing');
    await act(async () => {
      notify(fix());
    });
    expect(h.post).not.toHaveBeenCalled();
    click('Share my location with customer');
    view.rerender(
      <TechnicianTracking lang="en" viewer="provider" booking={{ ...booking, id: 'next' }} />,
    );
    expect(h.unwatch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: /Share my/ })).toBeVisible();
  });

  it('does not request the customer’s GPS and drops an expired map before the next refresh', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    h.get.mockResolvedValueOnce({
      data: { point: { ...point, updatedAt: new Date().toISOString() }, remainingMs: 2000 },
    });
    render(customer);
    expect(h.get).not.toHaveBeenCalled();
    click('متابعة موقع المهني');
    expect(await screen.findByTestId('map')).toHaveTextContent('36.2');
    expect(h.watch).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.queryByTestId('map')).toBeNull();
    expect(h.get).toHaveBeenCalledOnce();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(h.get).toHaveBeenCalledTimes(2);
    click('إغلاق الخريطة');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(h.get).toHaveBeenCalledTimes(2);
  });
});
