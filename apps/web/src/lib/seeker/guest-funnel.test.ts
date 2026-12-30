import { ESSENTIAL_ONLY, saveChoice } from '../tracking/consent';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { trackGuestStep } from './guest-funnel';

describe('anonymous guest activity', () => {
  beforeEach(() => saveChoice({ ...ESSENTIAL_ONLY, analytics: true }));
  afterEach(() => {
    saveChoice(ESSENTIAL_ONLY);
    vi.unstubAllGlobals();
  });
  it('sends only an allow-listed action without credentials or page details', () => {
    const send = vi.fn().mockResolvedValue({});
    vi.stubGlobal('fetch', send);
    trackGuestStep('verified');
    trackGuestStep('private' as never);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.stringMatching(/\/v1\/guest-funnel$/),
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: 'verified' }),
      }),
    );
  });

  it('does not send anonymous counts without analytics consent', () => {
    saveChoice(ESSENTIAL_ONLY);
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    trackGuestStep('explore');
    expect(send).not.toHaveBeenCalled();
  });
  it('respects Do Not Track', () => {
    const send = vi.fn();
    vi.stubGlobal('navigator', { doNotTrack: '1' });
    vi.stubGlobal('fetch', send);
    trackGuestStep('explore');
    expect(send).not.toHaveBeenCalled();
  });

  it('never retries or blocks a customer action on failure', async () => {
    const send = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', send);
    expect(trackGuestStep('published')).toBeUndefined();
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
