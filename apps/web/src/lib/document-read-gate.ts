import { CanceledError, type GenericAbortSignal } from 'axios';

const MAX_WAITING_READS = 64;

/**
 * WebKit rejects new XHRs while a document navigation is pending, before
 * pagehide. A rendering frame resumes after a native Cancel; timers can also
 * run during an accepted navigation and cannot establish that the page stayed.
 * Only new reads wait here. In-flight requests and mutations remain untouched.
 */
export function createDocumentReadGate(target: Window = window) {
  let state: 'active' | 'leaving' | 'cached' | 'closed' = 'active';
  let frame: number | undefined;
  let generation = 0;
  const waiting = new Set<(cancel: boolean) => void>();
  const cancelled = () => new CanceledError('Document navigation cancelled the read');
  const settle = (cancel: boolean) => {
    for (const finish of waiting) finish(cancel);
  };
  const clearFrame = () => {
    generation += 1;
    if (frame !== undefined) target.cancelAnimationFrame(frame);
    frame = undefined;
  };
  const resume = () => {
    clearFrame();
    state = 'active';
    settle(false);
  };
  const schedule = () => {
    if (state !== 'leaving' || frame !== undefined) return;
    const current = generation;
    frame = target.requestAnimationFrame(() => {
      if (current !== generation) return;
      frame = undefined;
      if (state === 'leaving' && target.document.visibilityState !== 'hidden') resume();
    });
  };
  const leave = () => {
    if (state === 'closed') return;
    clearFrame();
    state = 'leaving';
    schedule();
  };
  const hide = (event: PageTransitionEvent) => {
    clearFrame();
    state = event.persisted ? 'cached' : 'closed';
    if (!event.persisted) settle(true);
  };
  const show = (event: PageTransitionEvent) => {
    if (event.persisted && state === 'cached') resume();
  };
  target.addEventListener('beforeunload', leave);
  target.addEventListener('pagehide', hide);
  target.addEventListener('pageshow', show);
  target.document.addEventListener('visibilitychange', schedule);

  return {
    wait(signal?: GenericAbortSignal): Promise<void> | undefined {
      if (signal?.aborted || state === 'closed' || waiting.size >= MAX_WAITING_READS)
        return Promise.reject(cancelled());
      if (state === 'active') return undefined;
      return new Promise<void>((resolve, reject) => {
        const abort = () => finish(true);
        const finish = (cancel: boolean) => {
          waiting.delete(finish);
          signal?.removeEventListener?.('abort', abort);
          if (cancel || signal?.aborted) reject(cancelled());
          else resolve();
        };
        waiting.add(finish);
        signal?.addEventListener?.('abort', abort, { once: true });
      });
    },
    dispose() {
      clearFrame();
      state = 'closed';
      settle(true);
      target.removeEventListener('beforeunload', leave);
      target.removeEventListener('pagehide', hide);
      target.removeEventListener('pageshow', show);
      target.document.removeEventListener('visibilitychange', schedule);
    },
  };
}
