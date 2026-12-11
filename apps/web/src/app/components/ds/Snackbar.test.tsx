import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LangToggle, LanguageProvider } from '../../i18n/LanguageContext';
import { Snackbar } from './Snackbar';

const BOOKING_MESSAGE = 'Booked Omar! Job is now active.';

// Two bookings with the same provider deliberately have identical copy. The
// notice must follow the booking identity, not its text or callback identity.
function BookingNotice({
  onDismiss,
  onOpen,
}: {
  onDismiss: (bookingId: string | null) => void;
  onOpen: (bookingId: string | null) => void;
}) {
  const [bookingId, setBookingId] = useState<string | null>('booking-a');
  return (
    <>
      <button onClick={() => setBookingId('booking-b')}>Receive next booking</button>
      <output data-testid="booking-notice-id">{bookingId ?? 'none'}</output>
      <Snackbar
        visible={bookingId !== null}
        notificationId={bookingId ?? undefined}
        variant="success"
        message={BOOKING_MESSAGE}
        duration={4000}
        onDismiss={() => {
          onDismiss(bookingId);
          setBookingId(null);
        }}
        action={{ label: 'View booking', onClick: () => onOpen(bookingId) }}
      />
    </>
  );
}

function advance(milliseconds: number) {
  act(() => vi.advanceTimersByTime(milliseconds));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('Snackbar dismissal', () => {
  it.each([
    ['en', 'Dismiss notification'],
    ['ar', 'إغلاق الإشعار'],
  ] as const)(
    'names the focusable close button in %s and keeps the dismissal callback',
    (lang, name) => {
      localStorage.setItem('hsm.lang', lang);
      const onDismiss = vi.fn();
      render(
        <LanguageProvider>
          <Snackbar visible message="Connection notice" duration={0} onDismiss={onDismiss} />
        </LanguageProvider>,
      );
      const dismiss = screen.getByRole('button', { name });
      expect(dismiss).toHaveAttribute('type', 'button');
      expect(dismiss).toHaveClass('h-11', 'w-11', 'focus-visible:outline-2');
      expect(dismiss.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      act(() => dismiss.focus());
      expect(dismiss).toHaveFocus();
      fireEvent.click(dismiss);
      expect(onDismiss).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(320));
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('button', { name })).toBeNull();
    },
  );

  it('updates the accessible name without dismissing the active notification on language change', () => {
    const onDismiss = vi.fn();
    render(
      <LanguageProvider>
        <LangToggle />
        <Snackbar visible message="Connection notice" duration={0} onDismiss={onDismiss} />
      </LanguageProvider>,
    );
    const dismiss = screen.getByRole('button', { name: 'Dismiss notification' });
    fireEvent.click(screen.getByTestId('lang-toggle'));
    expect(screen.getByRole('button', { name: 'إغلاق الإشعار' })).toBe(dismiss);
    expect(screen.getByText('Connection notice')).toBeInTheDocument();
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe('Snackbar notice lifetime', () => {
  it.each(['manual', 'automatic'] as const)(
    'keeps the replacement booking and its action when an older %s dismissal finishes',
    (dismissal) => {
      const onDismiss = vi.fn();
      const onOpen = vi.fn();
      render(
        <LanguageProvider>
          <BookingNotice onDismiss={onDismiss} onOpen={onOpen} />
        </LanguageProvider>,
      );
      expect(screen.getByText(BOOKING_MESSAGE)).toBeInTheDocument();
      if (dismissal === 'manual') {
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
      } else {
        advance(4000);
      }
      advance(160);
      fireEvent.click(screen.getByRole('button', { name: 'Receive next booking' }));
      advance(321);

      expect(onDismiss).not.toHaveBeenCalled();
      expect(screen.getByTestId('booking-notice-id')).toHaveTextContent('booking-b');
      expect(screen.getByText(BOOKING_MESSAGE)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'View booking' }));
      expect(onOpen).toHaveBeenCalledExactlyOnceWith('booking-b');

      // The new booking gets its own full duration and exit animation.
      advance(4000 - 321);
      expect(onDismiss).not.toHaveBeenCalled();
      expect(screen.getByText(BOOKING_MESSAGE)).toBeInTheDocument();
      advance(320);
      expect(onDismiss).toHaveBeenCalledExactlyOnceWith('booking-b');
      expect(screen.getByTestId('booking-notice-id')).toHaveTextContent('none');
      expect(screen.queryByText(BOOKING_MESSAGE)).toBeNull();
    },
  );

  it('gives a same-text replacement a full duration even before the old notice starts closing', () => {
    const onDismiss = vi.fn();
    render(
      <LanguageProvider>
        <BookingNotice onDismiss={onDismiss} onOpen={() => {}} />
      </LanguageProvider>,
    );
    advance(3900);
    fireEvent.click(screen.getByRole('button', { name: 'Receive next booking' }));
    advance(421);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByText(BOOKING_MESSAGE)).toBeInTheDocument();
    advance(4000 - 421 + 320);
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith('booking-b');
  });

  it('uses the latest callback without extending the deadline on an unrelated rerender', () => {
    const firstDismiss = vi.fn();
    const latestDismiss = vi.fn();
    const view = render(
      <LanguageProvider>
        <Snackbar visible message="Notice" duration={1000} onDismiss={firstDismiss} />
      </LanguageProvider>,
    );
    advance(600);
    view.rerender(
      <LanguageProvider>
        <Snackbar visible message="Notice" duration={1000} onDismiss={latestDismiss} />
      </LanguageProvider>,
    );
    advance(400);
    expect(latestDismiss).not.toHaveBeenCalled();
    advance(320);
    expect(firstDismiss).not.toHaveBeenCalled();
    expect(latestDismiss).toHaveBeenCalledExactlyOnceWith();
    expect(screen.queryByText('Notice')).toBeNull();
  });

  it.each(['manual', 'automatic'] as const)(
    'cancels a pending %s dismissal when the notice owner unmounts',
    (dismissal) => {
      const onDismiss = vi.fn();
      const view = render(
        <LanguageProvider>
          <Snackbar visible message="Old account notice" duration={1000} onDismiss={onDismiss} />
        </LanguageProvider>,
      );
      if (dismissal === 'manual') {
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
      } else {
        advance(1000);
      }
      advance(160);
      view.unmount();
      advance(10000);
      expect(onDismiss).not.toHaveBeenCalled();
    },
  );

  it('does not let a previous close hide a notice after hide and reshow', () => {
    const oldDismiss = vi.fn();
    const newDismiss = vi.fn();
    const view = render(
      <LanguageProvider>
        <Snackbar visible notificationId="old" message="Notice" onDismiss={oldDismiss} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    advance(100);
    view.rerender(
      <LanguageProvider>
        <Snackbar visible={false} notificationId="old" message="Notice" onDismiss={oldDismiss} />
      </LanguageProvider>,
    );
    advance(100);
    view.rerender(
      <LanguageProvider>
        <Snackbar visible notificationId="new" message="Notice" onDismiss={newDismiss} />
      </LanguageProvider>,
    );
    advance(321);
    expect(oldDismiss).not.toHaveBeenCalled();
    expect(newDismiss).not.toHaveBeenCalled();
    expect(screen.getByText('Notice')).toBeInTheDocument();
  });
});
