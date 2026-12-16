import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderMapAccess } from '@homeservicemarketplace/contracts';
import { MapAccessBanner } from './MapAccessBanner';

const basic: ProviderMapAccess = {
  activeJobs: 0,
  maxConcurrentActiveJobs: 1,
  queuedJobs: 0,
  maxScheduledJobs: 0,
  canStart: true,
  canQueue: false,
  mapDelayMinutes: 15,
  nextVisibleAt: null,
  radiusKm: 3,
  priorityAlerts: false,
  directBookingEnabled: false,
};
afterEach(() => vi.useRealTimers());
describe('marketplace plan status', () => {
  it('counts down in RTL then asks the server for a fresh feed exactly once', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const refresh = vi.fn();
    render(
      <MemoryRouter>
        <MapAccessBanner
          ar
          access={{ ...basic, nextVisibleAt: '2026-01-01T00:01:02Z' }}
          refresh={refresh}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: /عرض أعمالي النشطة/ })).toBeNull();
    expect(screen.getByText('1:02')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('link', { name: 'باقتي' })).toHaveAttribute(
      'href',
      '/provider/annual-plans',
    );
    act(() => {
      vi.advanceTimersByTime(61000);
    });
    expect(screen.getByText('0:01')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('updates the plan, active and queued limits from the same feed response', () => {
    const view = (access: ProviderMapAccess, ar = true) => (
      <MemoryRouter>
        <MapAccessBanner access={access} ar={ar} refresh={vi.fn()} />
      </MemoryRouter>
    );
    const { rerender } = render(view(basic));
    expect(screen.getByText('0/1')).toBeInTheDocument();
    const upgraded = {
      ...basic,
      plan: { nameAr: 'الفضية', nameEn: 'Silver', maxRadiusKm: 10 },
      maxConcurrentActiveJobs: 3,
      maxScheduledJobs: 1,
      canQueue: true,
      mapDelayMinutes: 0,
    };
    rerender(view(upgraded));
    expect(screen.getByText('الفضية')).toBeInTheDocument();
    expect(screen.getByText('0/3')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('0/1').parentElement).toHaveTextContent('انتظار');
    expect(screen.getByText('النطاق المعتمد 3 كم · حدّ الباقة 10 كم')).toBeInTheDocument();

    rerender(view({ ...upgraded, activeJobs: 2, maxConcurrentActiveJobs: 4, radiusKm: 10 }, false));
    expect(screen.getByText('Silver')).toBeInTheDocument();
    expect(screen.getByText('2/4')).toBeInTheDocument();
    expect(screen.getByText('10 km')).toBeInTheDocument();
    expect(screen.queryByText('0/3')).toBeNull();
  });

  it('makes the capacity message itself actionable while keeping the plan link separate', () => {
    render(
      <MemoryRouter>
        <MapAccessBanner
          ar
          access={{ ...basic, activeJobs: 1, canStart: false }}
          refresh={vi.fn()}
        />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: /عرض أعمالي النشطة/ });
    expect(link).toHaveAttribute('href', '/provider/bookings?scope=active');
    expect(link).toContainElement(screen.getByRole('status'));
    expect(link).toHaveTextContent('1/1');
    expect(link).not.toContainElement(screen.getByRole('link', { name: 'باقتي' }));
  });

  it('explains capacity and the remaining kinds of eligible work', () => {
    const access = { ...basic, activeJobs: 1, canStart: false };
    const view = (canQueue: boolean, directBookingEnabled: boolean) => (
      <MemoryRouter>
        <MapAccessBanner
          ar={false}
          access={{ ...access, canQueue, directBookingEnabled }}
          refresh={vi.fn()}
        />
      </MemoryRouter>
    );
    const { rerender } = render(view(false, false));
    expect(screen.getByRole('status')).toHaveTextContent('active job limit');
    expect(screen.getByRole('link', { name: /View active jobs/ })).toHaveAttribute(
      'href',
      '/provider/bookings?scope=active',
    );
    rerender(view(true, false));
    expect(screen.getByRole('status')).toHaveTextContent('Scheduled requests only');
    rerender(view(true, true));
    expect(screen.getByRole('status')).toHaveTextContent('Scheduled and direct requests only');
  });
});
