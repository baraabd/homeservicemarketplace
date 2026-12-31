import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { heroSizes, heroSrcSet } from './hero-image';
import { houseScene } from './house-scene';
import { InteractiveHouse } from './InteractiveHouse';

const services = [
  'ac-repair',
  'electrical',
  'cleaning',
  'plumbing',
  'painting',
  'appliance-repair',
  'carpentry',
  'flooring',
].map((slug, sortOrder) => ({
  id: 'id-' + slug,
  slug,
  isLeaf: true,
  parentId: null,
  labelAr: slug === 'ac-repair' ? 'التكييف' : slug,
  labelEn: slug,
  sortOrder,
  icon: '',
}));

const props = {
  ar: true,
  professional: false,
  disabled: false,
  services,
  onSelect: vi.fn(),
};

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('InteractiveHouse', () => {
  it('previews each service on focus, only selects on activation and retains responsive image candidates', () => {
    const { container } = render(<InteractiveHouse {...props} />);
    const image = container.querySelector('img');
    expect(image).toHaveAttribute('sizes', heroSizes);
    expect(image).toHaveAttribute('srcset', heroSrcSet);
    expect(screen.getAllByRole('button')).toHaveLength(services.length);
    for (const [index, item] of services.entries()) {
      const button = screen.getByRole('button', { name: item.labelAr });
      fireEvent.focus(button);
      expect(container.querySelector('[data-effect]')).toHaveAttribute('data-effect', item.slug);
      expect(props.onSelect).toHaveBeenCalledTimes(index);
      fireEvent.click(button);
      expect(props.onSelect).toHaveBeenLastCalledWith(item);
      fireEvent.blur(button);
    }
    expect(container.querySelector('[data-effect]')).toBeNull();
  });

  it('keeps selection controlled across previews, role switches and removed categories', () => {
    const { rerender, container } = render(<InteractiveHouse {...props} selectedSlug="cleaning" />);
    const cleaning = screen.getByRole('button', { name: 'cleaning', pressed: true });
    const electrical = screen.getByRole('button', { name: 'electrical' });
    fireEvent.focus(electrical);
    expect(cleaning).toHaveAttribute('aria-pressed', 'true');
    fireEvent.blur(electrical);
    expect(container.querySelector('[data-effect]')).toHaveAttribute('data-effect', 'cleaning');
    rerender(
      <InteractiveHouse
        {...props}
        professional
        ar={false}
        services={[services[0], { ...services[1], isLeaf: false }]}
        selectedSlug="cleaning"
        disabled
      />,
    );
    expect(screen.getByRole('group', { name: /trade/ })).toBeVisible();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const ac = screen.getByRole('button', { name: 'ac-repair' });
    expect(ac).toBeDisabled();
    fireEvent.click(ac);
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(container.querySelector('[data-effect]')).toBeNull();
  });

  it('uses the local hour and month for four lighting periods and northern seasons', () => {
    expect(houseScene(new Date(2026, 11, 1, 21))).toEqual({ period: 'night', season: 'winter' });
    expect(houseScene(new Date(2026, 2, 1, 6))).toEqual({ period: 'morning', season: 'spring' });
    expect(houseScene(new Date(2026, 5, 1, 11))).toEqual({ period: 'day', season: 'summer' });
    expect(houseScene(new Date(2026, 8, 1, 17))).toEqual({ period: 'sunset', season: 'autumn' });
  });

  it('updates at the hour and resyncs when returning to the page', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 31, 19, 59, 59));
    const { unmount } = render(<InteractiveHouse {...props} />);
    const house = screen.getByRole('group');
    expect(house).toHaveAttribute('data-period', 'sunset');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(house).toHaveAttribute('data-period', 'night');
    vi.setSystemTime(new Date(2026, 8, 1, 7));
    fireEvent(document, new Event('visibilitychange'));
    expect(house).toHaveAttribute('data-period', 'morning');
    expect(house).toHaveAttribute('data-season', 'autumn');
    unmount();
  });
});
