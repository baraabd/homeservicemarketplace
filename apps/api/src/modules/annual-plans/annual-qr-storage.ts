import { Logger } from '@nestjs/common';
import type { AnnualPaymentMethod, ShamCashConfig } from '@homeservicemarketplace/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { MalwareScannerPort } from '../provider/verification/media/malware-scanner.port';
import type { RestrictedObjectStoragePort } from '../../infrastructure/storage/restricted-object-storage.port';
import { AppError } from '../../shared/errors/app-error';
import { readReceiptBytes, writeReceiptBytes } from '../money/manual-review/receipt-upload.service';
import { invalidAnnualImage, renderAnnualImage, validateAnnualImage } from './annual-image';
import { validQrImage } from './annual-plan-policy';
import { qrReference } from './annual-qr-reference';

function unavailable(): never {
  throw new AppError('DEPENDENCY_UNAVAILABLE', 'Private payment image unavailable.', 503);
}

export class AnnualQrStorage {
  private readonly logger = new Logger(AnnualQrStorage.name);

  constructor(
    private readonly driver: 'b2' | 's3' | 'local',
    private readonly objects?: RestrictedObjectStoragePort,
    private readonly scanner?: MalwareScannerPort,
  ) {}

  async upload(uri: string, previous: string | undefined, manualShamCash: boolean) {
    const objects = this.objects ?? unavailable();
    const [header, encoded] = uri.split(',');
    const extension = header === 'data:image/png;base64' ? 'png' : 'jpeg';
    let bytes: Buffer = Buffer.from(encoded, 'base64');
    let sha256 = createHash('sha256').update(bytes).digest('hex');
    const old = previous && qrReference(previous);
    if (
      previous &&
      old &&
      old.driver === this.driver &&
      old.sizeBytes === bytes.length &&
      old.sha256 === sha256 &&
      old.prefix === header + ','
    )
      return { value: previous, uri };

    if (this.driver === 'local' || (this.driver === 'b2' && !objects.putObjectFromBuffer))
      return unavailable();
    const id = randomUUID();
    if (manualShamCash) {
      // Only a bounded, server-rendered QR may be published without a scan.
      const maxBytes = Math.floor((65000 - header.length - 1) / 4) * 3;
      const mime = validateAnnualImage({ declaredMime: 'image/' + extension, bytes, maxBytes });
      bytes = await renderAnnualImage(bytes, mime, maxBytes);
      sha256 = createHash('sha256').update(bytes).digest('hex');
    } else {
      if (!this.scanner?.isRealScanner || this.scanner.scannerId === 'deterministic-test')
        return unavailable();
      const verdict = await this.scanner.scan({ assetId: id, bytes }).catch(unavailable);
      if (verdict.state === 'INFECTED') throw invalidAnnualImage();
      if (verdict.state !== 'CLEAN' || verdict.scannerId !== this.scanner.scannerId)
        return unavailable();
    }

    const value =
      this.driver + '-annual-qr:' + id + '.' + extension + ':' + bytes.length + ':' + sha256;
    const asset = qrReference(value) ?? unavailable();
    let written = false;
    try {
      await writeReceiptBytes(objects, asset.storageKey, 'image/' + extension, bytes);
      written = true;
      // Never publish a configuration until its exact private version is readable.
      await readReceiptBytes(objects, asset);
      return { value, uri: asset.prefix + bytes.toString('base64') };
    } catch {
      if (written) await this.discard(value);
      return unavailable();
    }
  }

  async discard(value: string) {
    const asset = qrReference(value);
    if (!asset || asset.driver !== this.driver || !this.objects) return;
    try {
      await this.objects.deleteObject(asset.storageKey);
    } catch {
      this.logger.warn('Annual payment QR cleanup failed');
    }
  }

  private async read(value: string) {
    const asset = qrReference(value);
    if (!asset) return value;
    if (asset.driver !== this.driver) return unavailable();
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
