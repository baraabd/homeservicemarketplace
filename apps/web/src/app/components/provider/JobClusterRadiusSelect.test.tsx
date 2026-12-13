import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useJobClusterRadius } from '../../hooks/provider/useJobClusterRadius';
import { LanguageProvider } from '../../i18n/LanguageContext';
import { JobClusterRadiusSelect, JobClusterSettings } from './JobClusterRadiusSelect';

function MapControl({ providerId }: { providerId?: string }) {
  const preference = useJobClusterRadius(providerId);
  return <JobClusterRadiusSelect {...preference} compact />;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Provider map grouping preference', () => {
  it('uses the same localized distances in settings and on the map across remounts', () => {
    localStorage.setItem('hsm.lang', 'ar');
    const settings = render(
      <LanguageProvider>
        <JobClusterSettings providerId="provider-1" />
      </LanguageProvider>,
    );
    const name = 'مسافة تجميع الطلبات';
    const control = screen.getByRole('combobox', { name });
    expect(control).toHaveAccessibleDescription(/نطاق عملك/);
    expect(control).toHaveValue('1');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      '250 م',
      '500 م',
      '1 كم',
      '2 كم',
      '5 كم',
    ]);
    fireEvent.change(control, { target: { value: '0.5' } });
    settings.unmount();

    render(
      <LanguageProvider>
        <MapControl providerId="provider-1" />
      </LanguageProvider>,
    );
    expect(screen.getByRole('combobox', { name })).toHaveDisplayValue('500 م');
  });

  it('does not save a global preference or mix different providers on the same device', () => {
    const { rerender } = render(<MapControl />);
    const control = screen.getByRole('combobox', { name: 'Request grouping distance' });
    expect(control).toBeDisabled();
    fireEvent.change(control, { target: { value: '5' } });
    expect(localStorage.length).toBe(0);
    rerender(<MapControl providerId="one" />);
    expect(control).toBeEnabled();
    fireEvent.change(control, { target: { value: '2' } });
    rerender(<MapControl providerId="two" />);
    expect(control).toHaveValue('1');
    fireEvent.change(control, { target: { value: '0.25' } });
    rerender(<MapControl providerId="one" />);
    expect(control).toHaveValue('2');
  });

  it('rejects invalid distances and follows updates from another tab', () => {
    const { result } = renderHook(() => useJobClusterRadius('one'));
    act(() => result.current.setRadiusKm(99));
    expect(result.current.radiusKm).toBe(1);
    expect(localStorage.length).toBe(0);
    act(() => result.current.setRadiusKm(2));
    const key = localStorage.key(0)!;
    for (const [value, expected] of [
      ['-1', 1],
      ['broken', 1],
      ['5', 5],
    ] as const) {
      localStorage.setItem(key, value);
      act(() => window.dispatchEvent(new StorageEvent('storage', { key })));
      expect(result.current.radiusKm).toBe(expected);
    }
  });

  it('keeps the selection for this tab when site storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage disabled');
    });
    const settings = render(<JobClusterSettings providerId="blocked" />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '5' } });
    settings.unmount();
    render(<MapControl providerId="blocked" />);
    expect(screen.getByRole('combobox')).toHaveValue('5');
  });
});
