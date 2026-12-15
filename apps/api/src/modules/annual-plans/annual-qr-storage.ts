import { Logger } from '@nestjs/common';
import type { AnnualPaymentMethod, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { MalwareScannerPort } from '../provider/verification/media/malware-scanner.port';
import type { RestrictedObjectStoragePort } from '../../infrastructure/storage/restricted-object-storage.port';
import { AppError } from '../../shared/errors/app-error';
import { readReceiptBytes } from '../money/manual-review/receipt-upload.service';
import { validQrImage } from './annual-plan-policy';
import { qrReference } from './annual-qr-reference';

function unavailable(): never {
  throw new AppError('DEPENDENCY_UNAVAILABLE', 'Private payment image unavailable.', 503);
}

export class AnnualQrStorage {
  private readonly logger = new Logger(AnnualQrStorage.name);

  constructor(
    private readonly objects?: RestrictedObjectStoragePort,
    private readonly scanner?: MalwareScannerPort,
  ) {}

  async upload(uri: string, previous?: string) {
    const objects = this.objects ?? unavailable();
    const [header, encoded] = uri.split(',');
    const extension = header === 'data:image/png;base64' ? 'png' : 'jpeg';
    const bytes = Buffer.from(encoded, 'base64');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const old = previous && qrReference(previous);
    if (
      previous &&
      old &&
      old.sizeBytes === bytes.length &&
      old.sha256 === sha256 &&
      old.prefix === header + ','
    )
      return previous;

    if (
      !objects.putObjectFromBuffer ||
      !this.scanner?.isRealScanner ||
      this.scanner.scannerId === 'deterministic-test'
    )
      return unavailable();
    const id = randomUUID();
    const verdict = await this.scanner.scan({ assetId: id, bytes }).catch(unavailable);
    if (verdict.state === 'INFECTED')
      throw new AppError('VALIDATION_ERROR', 'Invalid payment image.', 400);
    if (verdict.state !== 'CLEAN' || verdict.scannerId !== this.scanner.scannerId)
      return unavailable();

    const value = 'b2-annual-qr:' + id + '.' + extension + ':' + bytes.length + ':' + sha256;
    const asset = qrReference(value) ?? unavailable();
    let written = false;
    try {
      await objects.putObjectFromBuffer({
        key: asset.storageKey,
        body: bytes,
        contentType: 'image/' + extension,
        sizeBytes: bytes.length,
      });
      written = true;
      // Never publish a configuration until its exact private version is readable.
      await readReceiptBytes(objects, asset);
      return value;
    } catch {
      if (written) await this.discard(value);
      return unavailable();
    }
  }

  async discard(value: string) {
    const asset = qrReference(value);
    if (!asset || !this.objects) return;
    try {
      await this.objects.deleteObject(asset.storageKey);
    } catch {
      this.logger.warn('Annual payment QR cleanup failed');
    }
  }

  private async read(value: string) {
    const asset = qrReference(value);
    if (!asset) return value;
    const bytes = await readReceiptBytes(this.objects ?? unavailable(), asset).catch(unavailable);
    const uri = asset.prefix + bytes.toString('base64');
    if (!validQrImage(uri)) return unavailable();
    return uri;
  }

  /** Resolve only the already-authorized subset, after the database snapshot closes. */
  async hydrate<T extends { shamCash: ShamCashConfig; methods: AnnualPaymentMethod[] }>(
    catalog: T,
  ) {
    const shamCash = {
      ...catalog.shamCash,
      qrImageUrl: await this.read(catalog.shamCash.qrImageUrl),
    };
    const methods: AnnualPaymentMethod[] = [];
    for (const method of catalog.methods) {
      const qrImageUrl =
        method.id === 'shamcash' ? shamCash.qrImageUrl : await this.read(method.qrImageUrl);
      methods.push({ ...method, qrImageUrl });
    }
    return { ...catalog, shamCash, methods };
  }
}
