import { isCancel } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentReadGate } from './document-read-gate';

let gate: ReturnType<typeof createDocumentReadGate>;
let visibility: DocumentVisibilityState;
let nextFrame: number;
let frames: Map<number, FrameRequestCallback>;

beforeEach(() => {
  visibility = 'visible';
  nextFrame = 0;
  frames = new Map();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  // Keep the captured callback available so tests can deliberately deliver a
  // stale frame even after native cancellation was requested.
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  gate = createDocumentReadGate();
});

afterEach(() => {
  gate.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderFrame(id = nextFrame) {
  const callback = frames.get(id);
  expect(callback, `scheduled rendering frame ${id}`).toBeTypeOf('function');
  callback!(0);
}

function transition(type: 'pagehide' | 'pageshow', persisted: boolean) {
  const event = new Event(type);
  Object.defineProperty(event, 'persisted', { value: persisted });
  window.dispatchEvent(event);
}

function observe(promise: Promise<void> | undefined) {
  if (!promise) throw new Error('Expected the read to wait for document readiness');
  const resolved = vi.fn();
  const rejected = vi.fn();
  const settled = promise.then(resolved, rejected);
  return { resolved, rejected, settled };
}

async function expectPending(read: ReturnType<typeof observe>) {
  await Promise.resolve();
  expect(read.resolved).not.toHaveBeenCalled();
  expect(read.rejected).not.toHaveBeenCalled();
}

async function expectCancelled(read: ReturnType<typeof observe>) {
  await read.settled;
  expect(read.resolved).not.toHaveBeenCalled();
  expect(read.rejected).toHaveBeenCalledOnce();
  const error: unknown = read.rejected.mock.calls[0][0];
  expect(isCancel(error)).toBe(true);
  expect(error).toMatchObject({ code: 'ERR_CANCELED' });
}

describe('document readiness for new reads', () => {
  it('lets an active document proceed immediately without adding abort listeners', () => {
    const controller = new AbortController();
    const listen = vi.spyOn(controller.signal, 'addEventListener');

    expect(gate.wait()).toBeUndefined();
    expect(gate.wait(controller.signal)).toBeUndefined();
    expect(listen).not.toHaveBeenCalled();
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'keeps departure reads pending through timers and focus regardless of defaultPrevented=%s',
    async (defaultPrevented) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      const event = new Event('beforeunload', { cancelable: true });
      if (defaultPrevented) event.preventDefault();
      window.dispatchEvent(event);
      const read = observe(gate.wait());
      const timer = vi.fn();
      setTimeout(timer, 1_000);

      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('pointerdown'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      transition('pageshow', false);
      await vi.advanceTimersByTimeAsync(15_000);

      expect(timer).toHaveBeenCalledOnce();
      expect(event.defaultPrevented).toBe(defaultPrevented);
      await expectPending(read);
      expect(window.requestAnimationFrame).toHaveBeenCalledOnce();
    },
  );

  it('releases all waiting reads on the rendering frame after Cancel without additional input', async () => {
    const controller = new AbortController();
    const listen = vi.spyOn(controller.signal, 'addEventListener');
    const unlisten = vi.spyOn(controller.signal, 'removeEventListener');
    window.dispatchEvent(new Event('beforeunload'));
    const first = observe(gate.wait(controller.signal));
    const second = observe(gate.wait());
    await expectPending(first);
    await expectPending(second);

    renderFrame();
    await Promise.all([first.settled, second.settled]);

    expect(first.resolved).toHaveBeenCalledOnce();
    expect(second.resolved).toHaveBeenCalledOnce();
    expect(first.rejected).not.toHaveBeenCalled();
    expect(second.rejected).not.toHaveBeenCalled();
    expect(unlisten).toHaveBeenCalledWith('abort', listen.mock.calls[0][1]);
    expect(gate.wait()).toBeUndefined();
    controller.abort();
    await Promise.resolve();
    expect(first.rejected).not.toHaveBeenCalled();
  });

  it('waits through a hidden frame and resumes when the document becomes visible and renders', async () => {
    visibility = 'hidden';
    window.dispatchEvent(new Event('beforeunload'));
    const read = observe(gate.wait());
    renderFrame();
    await expectPending(read);

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    await expectPending(read);
    renderFrame();
    await read.settled;

    expect(read.resolved).toHaveBeenCalledOnce();
    expect(read.rejected).not.toHaveBeenCalled();
  });

  it('does not let a stale frame from an earlier departure release the current waiters', async () => {
    window.dispatchEvent(new Event('beforeunload'));
    const staleFrame = nextFrame;
    const read = observe(gate.wait());
    window.dispatchEvent(new Event('beforeunload'));
    const currentFrame = nextFrame;
    expect(currentFrame).not.toBe(staleFrame);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(staleFrame);

    renderFrame(staleFrame);
    await expectPending(read);
    // A stale callback must not clear the pending current-frame lock either.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);
    renderFrame(currentFrame);
    await read.settled;
    expect(read.resolved).toHaveBeenCalledOnce();
    expect(read.rejected).not.toHaveBeenCalled();
  });

  it('rejects an already-aborted caller without registering an abort listener', async () => {
    const controller = new AbortController();
    controller.abort();
    const listen = vi.spyOn(controller.signal, 'addEventListener');

    await expectCancelled(observe(gate.wait(controller.signal)));
    expect(listen).not.toHaveBeenCalled();
    expect(gate.wait()).toBeUndefined();
  });

  it('removes the abort listener and only cancels the caller that stopped waiting', async () => {
    window.dispatchEvent(new Event('beforeunload'));
    const controller = new AbortController();
    const listen = vi.spyOn(controller.signal, 'addEventListener');
    const unlisten = vi.spyOn(controller.signal, 'removeEventListener');
    const cancelled = observe(gate.wait(controller.signal));
    const continuing = observe(gate.wait());

    controller.abort();
    await expectCancelled(cancelled);
    expect(unlisten).toHaveBeenCalledWith('abort', listen.mock.calls[0][1]);
    await expectPending(continuing);
    renderFrame();
    await continuing.settled;

    expect(continuing.resolved).toHaveBeenCalledOnce();
    expect(continuing.rejected).not.toHaveBeenCalled();
    expect(cancelled.rejected).toHaveBeenCalledOnce();
  });

  it('bounds the waiting queue at 64 reads and reuses capacity freed by caller cancellation', async () => {
    window.dispatchEvent(new Event('beforeunload'));
    const controllers = Array.from({ length: 64 }, () => new AbortController());
    const reads = controllers.map((controller) => observe(gate.wait(controller.signal)));
    const overflow = observe(gate.wait());
    await expectCancelled(overflow);
    await expectPending(reads[63]);

    controllers[0].abort();
    await expectCancelled(reads[0]);
    const replacement = observe(gate.wait());
    await expectPending(replacement);
    await expectCancelled(observe(gate.wait()));
    renderFrame();
    await Promise.all([...reads.map((read) => read.settled), replacement.settled]);

    for (const read of reads.slice(1)) {
      expect(read.resolved).toHaveBeenCalledOnce();
      expect(read.rejected).not.toHaveBeenCalled();
    }
    expect(replacement.resolved).toHaveBeenCalledOnce();
    expect(overflow.rejected).toHaveBeenCalledOnce();
    expect(gate.wait()).toBeUndefined();
  });

  it('permanently closes on a final pagehide and ignores later frames or pageshow', async () => {
    window.dispatchEvent(new Event('beforeunload'));
    const staleFrame = nextFrame;
    const read = observe(gate.wait());
    transition('pagehide', false);
    await expectCancelled(read);

    renderFrame(staleFrame);
    transition('pageshow', false);
    transition('pageshow', true);
    window.dispatchEvent(new Event('beforeunload'));
    document.dispatchEvent(new Event('visibilitychange'));

    await expectCancelled(observe(gate.wait()));
    expect(window.requestAnimationFrame).toHaveBeenCalledOnce();
    expect(read.rejected).toHaveBeenCalledOnce();
  });

  it('retains cached reads until persisted pageshow and ignores stale frames or ordinary pageshow', async () => {
    window.dispatchEvent(new Event('beforeunload'));
    const staleFrame = nextFrame;
    const beforeHide = observe(gate.wait());
    transition('pagehide', true);
    const whileCached = observe(gate.wait());
    const controller = new AbortController();
    const cancelledWhileCached = observe(gate.wait(controller.signal));
    controller.abort();
    await expectCancelled(cancelledWhileCached);

    renderFrame(staleFrame);
    transition('pageshow', false);
    document.dispatchEvent(new Event('visibilitychange'));
    await expectPending(beforeHide);
    await expectPending(whileCached);
    expect(window.requestAnimationFrame).toHaveBeenCalledOnce();

    transition('pageshow', true);
    await Promise.all([beforeHide.settled, whileCached.settled]);
    expect(beforeHide.resolved).toHaveBeenCalledOnce();
    expect(whileCached.resolved).toHaveBeenCalledOnce();
    expect(beforeHide.rejected).not.toHaveBeenCalled();
    expect(whileCached.rejected).not.toHaveBeenCalled();
    expect(gate.wait()).toBeUndefined();
  });

  it('does not treat an unpaired persisted pageshow as proof that departure was canceled', async () => {
    window.dispatchEvent(new Event('beforeunload'));
    const read = observe(gate.wait());
    transition('pageshow', true);
    await expectPending(read);
    renderFrame();
    await read.settled;
    expect(read.resolved).toHaveBeenCalledOnce();
  });

  it('disposes every lifecycle listener and pending read without allowing late callbacks to reopen it', async () => {
    gate.dispose();
    const registerWindow = vi.spyOn(window, 'addEventListener');
    const unregisterWindow = vi.spyOn(window, 'removeEventListener');
    const registerDocument = vi.spyOn(document, 'addEventListener');
    const unregisterDocument = vi.spyOn(document, 'removeEventListener');
    gate = createDocumentReadGate();
    const controller = new AbortController();
    const listen = vi.spyOn(controller.signal, 'addEventListener');
    const unlisten = vi.spyOn(controller.signal, 'removeEventListener');
    window.dispatchEvent(new Event('beforeunload'));
    const staleFrame = nextFrame;
    const read = observe(gate.wait(controller.signal));

    gate.dispose();
    await expectCancelled(read);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(staleFrame);
    expect(unlisten).toHaveBeenCalledWith('abort', listen.mock.calls[0][1]);
    for (const [type, listener] of registerWindow.mock.calls) {
      expect(unregisterWindow).toHaveBeenCalledWith(type, listener);
    }
    for (const [type, listener] of registerDocument.mock.calls) {
      expect(unregisterDocument).toHaveBeenCalledWith(type, listener);
    }
    expect(registerWindow.mock.calls.map(([type]) => type)).toEqual([
      'beforeunload',
      'pagehide',
      'pageshow',
    ]);
    expect(registerDocument.mock.calls.map(([type]) => type)).toEqual(['visibilitychange']);

    renderFrame(staleFrame);
    window.dispatchEvent(new Event('beforeunload'));
    transition('pageshow', true);
    document.dispatchEvent(new Event('visibilitychange'));
    await expectCancelled(observe(gate.wait()));
    expect(window.requestAnimationFrame).toHaveBeenCalledOnce();
    expect(read.rejected).toHaveBeenCalledOnce();
  });
});
