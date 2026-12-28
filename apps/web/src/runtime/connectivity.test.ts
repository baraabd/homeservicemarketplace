import { onlineManager } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { isOffline, startConnectivity } from './connectivity';

const network = vi.hoisted(() => ({ addListener: vi.fn(), getStatus: vi.fn() }));
vi.mock('./environment', () => ({ nativeRuntime: true }));
vi.mock('@capacitor/network', () => ({ Network: network }));

it('pauses and resumes online mutations from native status alone and detaches on cleanup', async () => {
  const remove = vi.fn().mockResolvedValue(undefined);
  network.addListener.mockResolvedValue({ remove });
  network.getStatus.mockResolvedValue({ connected: false });
  const stop = startConnectivity();
  try {
    await vi.waitFor(() => {
      expect(network.addListener).toHaveBeenCalledWith('networkStatusChange', expect.any(Function));
      expect(isOffline()).toBe(true);
      expect(onlineManager.isOnline()).toBe(false);
    });
    const emit = network.addListener.mock.calls[0][1];
    emit({ connected: true });
    expect(isOffline()).toBe(false);
    expect(onlineManager.isOnline()).toBe(true);
    emit({ connected: false });
    expect(onlineManager.isOnline()).toBe(false);
    emit({ connected: true });
    stop();
    expect(remove).toHaveBeenCalledOnce();
    emit({ connected: false });
    expect(onlineManager.isOnline()).toBe(true);
  } finally {
    if (!remove.mock.calls.length) stop();
    onlineManager.setOnline(true);
  }
});
