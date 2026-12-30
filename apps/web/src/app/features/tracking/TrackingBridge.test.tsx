import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ESSENTIAL_ONLY, saveChoice } from '../../../lib/tracking/consent';
import { identify, resetJourney } from '../../../lib/tracking/transport';
import { observePage } from '../../../lib/tracking/engagement';
import TrackingBridge from './TrackingBridge';

vi.mock('../../../lib/tracking/transport', () => ({ identify: vi.fn(), resetJourney: vi.fn() }));
vi.mock('../../../lib/tracking/engagement', () => ({ observePage: vi.fn() }));
vi.mock('./ExitSurvey', () => ({ default: () => null }));

const choice = { ...ESSENTIAL_ONLY, analytics: true };

function journey(account: string, path = '/provider') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <TrackingBridge account={account} choice={choice} />
    </MemoryRouter>
  );
}

afterEach(() => {
  saveChoice(ESSENTIAL_ONLY);
  vi.resetAllMocks();
});

describe('consented tracking lifecycle', () => {
  it('detaches the previous account before starting a new observer on the same route', () => {
    saveChoice(choice);
    const stop = vi.fn();
    vi.mocked(observePage).mockReturnValue(stop);
    const view = render(journey('first'));
    expect(identify).toHaveBeenCalledWith('provider');
    expect(resetJourney).not.toHaveBeenCalled();
    view.rerender(journey('second'));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledBefore(vi.mocked(resetJourney));
    expect(resetJourney).toHaveBeenCalledWith(false);
    expect(observePage).toHaveBeenCalledTimes(2);
    expect(identify).toHaveBeenCalledTimes(2);
    saveChoice(ESSENTIAL_ONLY);
    expect(resetJourney).toHaveBeenLastCalledWith(true);
    view.unmount();
    expect(stop).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('auth:credentials-reset'));
    expect(resetJourney).toHaveBeenCalledTimes(2);
  });

  it.each(['/admin/tracking', '/technical'])('ignores restricted page %s', (path) => {
    saveChoice(choice);
    const view = render(journey('operator', path));
    expect(observePage).not.toHaveBeenCalled();
    expect(identify).not.toHaveBeenCalled();
    view.unmount();
  });
});
