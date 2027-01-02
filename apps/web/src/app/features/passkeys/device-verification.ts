import { WebAuthnAbortService } from '@simplewebauthn/browser';

// The browser may treat the WebAuthn timeout as a hint. Never wait beyond
// the two-minute challenge window, even if a credential provider stops replying.
const MAX_WAIT_MS = 120_000;
export function deviceTimeoutMs(timeout?: number) {
  return typeof timeout === 'number' && Number.isFinite(timeout)
    ? Math.max(0, Math.min(MAX_WAIT_MS, timeout))
    : MAX_WAIT_MS;
}

// SimpleWebAuthn shares its abort controller across create() and get(). Only
// the call that owns the device prompt may cancel it.
let inUse = false;

export async function runDeviceVerification<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<T> {
  const wait = deviceTimeoutMs(timeoutMs);
  if (signal.aborted || inUse) throw new DOMException('Verification cancelled', 'AbortError');
  if (wait <= 0) throw new DOMException('Challenge expired', 'TimeoutError');

  inUse = true;
  const deadline = Date.now() + wait;
  let rejectPrompt: (reason: DOMException) => void;
  const stopped = new Promise<never>((_, reject) => {
    rejectPrompt = reject;
  });
  function stop(reason: 'AbortError' | 'TimeoutError') {
    rejectPrompt(new DOMException('Verification stopped', reason));
    WebAuthnAbortService.cancelCeremony();
  }
  const cancel = () => stop('AbortError');
  const timer = window.setTimeout(() => stop('TimeoutError'), wait);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    // Invoke synchronously in the click handler. A late result from a provider
    // that ignored abort is observed by race but cannot reach the API.
    const result = await Promise.race([stopped, operation()]);
    if (signal.aborted) throw new DOMException('Verification cancelled', 'AbortError');
    if (Date.now() >= deadline) throw new DOMException('Challenge expired', 'TimeoutError');
    return result;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    inUse = false;
  }
}
