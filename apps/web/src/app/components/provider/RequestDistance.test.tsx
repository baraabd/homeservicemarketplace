import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RequestDistance } from './RequestDistance';

describe('RequestDistance', () => {
  it('distinguishes known zero from missing data and prefers the saved work point', () => {
    const { container } = render(
      <RequestDistance lang="ar" distanceKm={0} estimatedDistanceKm={2} />,
    );
    expect(container).toHaveTextContent('0 كم');
    expect(container).toHaveTextContent('من موقع عملك');
    expect(container).not.toHaveTextContent('تقديريًا');
    expect(container.querySelector('bdi')).toHaveAttribute('dir', 'rtl');
  });

  it('formats nearby distances in metres with the localized origin and no false precision', () => {
    const { container, rerender } = render(<RequestDistance lang="ar" distanceKm={0.3} />);
    expect(container).toHaveTextContent('300 م');
    rerender(<RequestDistance lang="en" distanceKm={4.5} />);
    expect(container).toHaveTextContent('4.5 km');
    expect(container).toHaveTextContent('Straight line from your work pin');
    expect(container.querySelector('bdi')).toHaveAttribute('dir', 'ltr');
  });

  it('identifies city-centre estimates in both languages', () => {
    const { container, rerender } = render(
      <RequestDistance lang="ar" distanceKm={null} estimatedDistanceKm={1.6} />,
    );
    expect(container).toHaveTextContent('1.6 كم');
    expect(container).toHaveTextContent('تقديريًا من وسط مدينة العمل');
    rerender(<RequestDistance lang="en" estimatedDistanceKm={0.5} />);
    expect(container).toHaveTextContent('500 m');
    expect(container).toHaveTextContent('Estimated from the work city centre');
  });

  it.each([undefined, null, NaN, -1, Infinity])(
    'handles missing or invalid values (%s)',
    (distanceKm) => {
      const { container } = render(<RequestDistance lang="ar" distanceKm={distanceKm} />);
      expect(container).toHaveTextContent('المسافة غير متاحة');
      expect(container.querySelector('bdi')).toBeNull();
    },
  );
});
