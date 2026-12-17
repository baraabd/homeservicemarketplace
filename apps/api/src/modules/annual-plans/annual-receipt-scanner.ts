import type {
  MalwareScannerPort,
  ScanVerdict,
} from '../provider/verification/media/malware-scanner.port';
import type { TechnicalIncidentsService } from '../technical-monitor/technical-incidents.service';

type Outcome = 'CLEAN' | 'INFECTED' | 'DISABLED' | 'UNAVAILABLE' | 'TIMEOUT';
const PROBE_TTL_MS = 30_000;

/** Readiness is advisory. Each upload gets its own verdict even if a recent
 * probe failed, so recovery does not require restarting or changing a flag. */
export class AnnualReceiptScanner {
  private cached?: { ready: boolean; expires: number };
  private probing?: Promise<boolean>;

  constructor(
    private readonly scanner: MalwareScannerPort,
    private readonly incidents?: Pick<TechnicalIncidentsService, 'captureReceiptScannerFailure'>,
  ) {}

  get configured() {
    return this.scanner.isRealScanner && this.scanner.scannerId !== 'deterministic-test';
  }

  check() {
    if (this.cached && this.cached.expires > Date.now()) return Promise.resolve(this.cached.ready);
    if (!this.probing) {
      // A real, harmless INSTREAM request tests the same path as an upload.
      const previous = this.cached;
      this.probing = this.scan('readiness', Buffer.from('HSM scanner readiness check'), 2_000)
        .then((result) => {
          // A concurrent receipt verdict is more informative than a stale probe.
          if (previous === this.cached) this.observe(result, true);
          return this.cached?.ready === true;
        })
        .finally(() => {
          this.probing = undefined;
        });
    }
    return this.probing;
  }

  async inspect(assetId: string, bytes: Buffer) {
    const outcome = await this.scan(assetId, bytes, 5_000);
    this.observe(outcome, false);
    return outcome;
  }

  private observe(outcome: Outcome, probe: boolean) {
    const ready = outcome === 'CLEAN' || (!probe && outcome === 'INFECTED');
    this.cached = { ready, expires: Date.now() + PROBE_TTL_MS };
    if (!ready) {
      const reason = outcome === 'TIMEOUT' || outcome === 'DISABLED' ? outcome : 'UNAVAILABLE';
      this.incidents?.captureReceiptScannerFailure(reason);
    }
  }

  private async scan(assetId: string, bytes: Buffer, timeoutMs: number): Promise<Outcome> {
    if (!this.configured) return 'DISABLED';
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          resolve(null);
          controller.abort();
        }, timeoutMs);
        timer.unref();
      });
      const result: ScanVerdict | null = await Promise.race([
        this.scanner.scan({ assetId, bytes, signal: controller.signal }),
        deadline,
      ]);
      if (result?.state === 'INFECTED') return 'INFECTED';
      if (result?.state === 'CLEAN' && result.scannerId === this.scanner.scannerId) return 'CLEAN';
      if (controller.signal.aborted || (result?.state === 'FAILED' && result.reason === 'timeout'))
        return 'TIMEOUT';
      return 'UNAVAILABLE';
    } catch {
      return controller.signal.aborted ? 'TIMEOUT' : 'UNAVAILABLE';
    } finally {
      clearTimeout(timer);
    }
  }
}
