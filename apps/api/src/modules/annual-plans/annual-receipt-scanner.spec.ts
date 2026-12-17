import { AnnualReceiptScanner } from './annual-receipt-scanner';

const clean = { state: 'CLEAN', scannerId: 'clamav' };
const sample = Buffer.from('receipt fixture');

function fixture() {
  const scan = jest.fn().mockResolvedValue(clean);
  const captureReceiptScannerFailure = jest.fn();
  const scanner = new AnnualReceiptScanner(
    { scannerId: 'clamav', isRealScanner: true, scan },
    { captureReceiptScannerFailure },
  );
  return { scan, scanner, captureReceiptScannerFailure };
}

describe('annual receipt scanner health', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('coalesces actual scan probes and recovers after a transient outage', async () => {
    jest.useFakeTimers();
    const { scan, scanner, captureReceiptScannerFailure } = fixture();
    scan.mockRejectedValueOnce(new Error('sensitive transport details'));
    expect(await Promise.all([scanner.check(), scanner.check()])).toEqual([false, false]);
    expect(await scanner.check()).toBe(false);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(captureReceiptScannerFailure.mock.calls).toEqual([['UNAVAILABLE']]);
    await jest.advanceTimersByTimeAsync(30_001);
    expect(await scanner.check()).toBe(true);
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('bounds unresponsive probes and uploads, aborts the transport, and immediately retries new receipts', async () => {
    jest.useFakeTimers();
    const { scan, scanner, captureReceiptScannerFailure } = fixture();
    scan.mockReturnValueOnce(new Promise(() => {})).mockReturnValueOnce(new Promise(() => {}));
    const checking = scanner.check();
    await jest.advanceTimersByTimeAsync(2_000);
    expect(await checking).toBe(false);
    const upload = scanner.inspect('one', sample);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(await upload).toBe('TIMEOUT');
    for (const [input] of scan.mock.calls) expect(input.signal.aborted).toBe(true);
    expect(captureReceiptScannerFailure.mock.calls).toEqual([['TIMEOUT'], ['TIMEOUT']]);
    expect(await scanner.inspect('two', sample)).toBe('CLEAN');
    expect(await scanner.check()).toBe(true);
    expect(scan).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('never replaces a recent upload failure with an older probe result', async () => {
    const { scan, scanner } = fixture();
    let finish!: (value: typeof clean) => void;
    const probe = new Promise<typeof clean>((resolve) => {
      finish = resolve;
    });
    scan.mockReturnValueOnce(probe).mockResolvedValueOnce({ state: 'UNAVAILABLE' });
    const check = scanner.check();
    expect(await scanner.inspect('upload', sample)).toBe('UNAVAILABLE');
    finish(clean);
    expect(await check).toBe(false);
    expect(await scanner.check()).toBe(false);
  });

  it.each([
    [{ state: 'FAILED', reason: 'timeout' }, 'TIMEOUT'],
    [{ state: 'UNAVAILABLE' }, 'UNAVAILABLE'],
    [{ state: 'FAILED', reason: 'scanner-error' }, 'UNAVAILABLE'],
    [{ state: 'CLEAN', scannerId: 'another-adapter' }, 'UNAVAILABLE'],
  ] as const)('reports only a bounded reason for %o', async (verdict, expected) => {
    const { scan, scanner, captureReceiptScannerFailure } = fixture();
    scan.mockResolvedValueOnce(verdict);
    expect(await scanner.inspect('upload', sample)).toBe(expected);
    expect(captureReceiptScannerFailure.mock.calls).toEqual([[expected]]);
  });
});
