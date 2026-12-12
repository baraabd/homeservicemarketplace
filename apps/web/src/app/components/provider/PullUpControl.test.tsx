import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const preference = vi.hoisted(() => ({ reducedMotion: false }));
vi.mock('motion/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('motion/react')>()),
  // Only the device preference is controlled; the animation engine remains real.
  useReducedMotion: () => preference.reducedMotion,
}));

import { PullUpControl } from './PullUpControl';

async function sampleTransforms(elements: HTMLElement[]) {
  const samples: string[][] = [];
  await act(async () => {
    for (let frame = 0; frame < 6; frame += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      samples.push(elements.map((element) => element.style.transform));
    }
  });
  return samples;
}

describe('PullUpControl motion and interaction', () => {
  beforeEach(() => {
    preference.reducedMotion = false;
  });

  it('keeps the click target stationary while the decorative cue moves', async () => {
    const onOpen = vi.fn();
    render(<PullUpControl label="Pull up to see requests" count={3} hasMore onOpen={onOpen} />);
    const button = screen.getByRole('button', { name: 'Pull up to see requests 3+' });
    const cue = screen.getByTestId('pull-up-cue');

    // Prove real animation is running before checking its target. This fails
    // if the button itself moves, rather than passing on a motionless DOM stub.
    await waitFor(() =>
      expect([button, cue].some((element) => element.style.transform.includes('translateY'))).toBe(
        true,
      ),
    );
    const samples = await sampleTransforms([button, cue]);
    expect(samples.every(([target]) => target === '' || target === 'none')).toBe(true);
    expect(samples.some(([, decoration]) => decoration.includes('translateY'))).toBe(true);
    expect(cue).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps both target and cue stationary when reduced motion is requested', async () => {
    preference.reducedMotion = true;
    const onOpen = vi.fn();
    render(
      <PullUpControl label="Pull up to see requests" count={0} hasMore={false} onOpen={onOpen} />,
    );
    const button = screen.getByRole('button', { name: 'Pull up to see requests 0' });
    const cue = screen.getByTestId('pull-up-cue');
    const samples = await sampleTransforms([button, cue]);
    expect(samples.every((frame) => frame.every((value) => value === '' || value === 'none'))).toBe(
      true,
    );
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
