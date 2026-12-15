import { createHmac } from 'node:crypto';
import type { PrismaClient } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';
import type { TelemetryService } from '../telemetry/telemetry.service';
import { apiUploadOrigin, createApiUploadGrant, verifyApiUploadGrant } from './api-upload-grant';
import { b2Session } from './b2-objects';
import { StorageFaultError } from './storage-diagnostics';
import { LocalDiskRestrictedStorageAdapter } from './local-disk-restricted-storage.adapter';
import { validateKey } from './local-disk-storage.adapter';
import {
  RestrictedObjectStoragePort,
  type RestrictedReadExpectation,
  type RestrictedErasureReceipt,
} from './restricted-object-storage.port';
import { StoragePort, type PresignUploadInput, type SignedUploadInput } from './storage.port';

function mediaNamespace(key: string) {
  validateKey(key);
  if (key.startsWith('portfolio-staging/')) return 'portfolio-staging';
  if (/^(?:requests|avatars)\//u.test(key)) return 'public';
  throw new Error('invalid-key');
}

function restrictedKey(key: string) {
  validateKey(key);
  if (!/^(?:verification|financial-receipts)\//u.test(key)) throw new Error('invalid-key');
  return key;
}

export class B2StorageAdapter extends StoragePort {
  constructor(
    private readonly config: AppConfigService,
    db: PrismaClient,
    telemetry?: TelemetryService,
    private readonly store = b2Session(config, db, telemetry),
  ) {
    super();
  }

  private signingSecret() {
    const secret = this.config.get('MEDIA_SIGNING_SECRET') || this.config.get('JWT_ACCESS_SECRET');
    const bucket = this.config.get('B2_BUCKET');
    if (!secret || !bucket) throw new StorageFaultError('misconfigured');
    // A grant issued before a storage switch must not upload into a new bucket.
    return createHmac('sha256', secret)
      .update('hsm:b2:upload:' + bucket.toLowerCase())
      .digest('hex');
  }

  async presignUpload(input: PresignUploadInput) {
    const grant = createApiUploadGrant(
      input,
      this.signingSecret(),
      this.config.get('PUBLIC_API_URL') ?? '',
    );
    await this.store.reserve(mediaNamespace(input.key), input.key);
    return { ...grant, fileUrl: this.publicUrlForKey(input.key) };
  }

  async acceptUpload(input: SignedUploadInput) {
    verifyApiUploadGrant(input, this.signingSecret());
    await this.store.write(mediaNamespace(input.key), input.key, input);
  }

  publicUrlForKey(key: string) {
    mediaNamespace(key);
    return apiUploadOrigin(this.config.get('PUBLIC_API_URL')) + '/v1/media/files/' + key;
  }

  readObjectHead(key: string, byteCount: number) {
    return this.store.head(mediaNamespace(key), key, byteCount);
  }

  readObjectStream(key: string) {
    return this.store.read(mediaNamespace(key), key);
  }

  deleteObject(key: string) {
    return this.store.erase(mediaNamespace(key), key);
  }

  headBuckets(signal: AbortSignal) {
    return this.store.check(signal);
  }
  close() {
    this.store.close();
  }
  onModuleDestroy() {
    this.close();
  }
}

/** Identity, dispute and financial documents never expose an object URL. */
export class B2RestrictedStorageAdapter extends RestrictedObjectStoragePort {
  constructor(
    private readonly config: AppConfigService,
    db: PrismaClient,
    telemetry?: TelemetryService,
    private readonly store = b2Session(config, db, telemetry),
  ) {
    super();
  }

  async assertReservationReady() {
    await this.store.check();
  }

  async reserveObject(key: string, existing = false) {
    const checked = restrictedKey(key);
    if (existing) {
      // An existing B2 reservation may even be retired (repeated cleanup).
      // Never retire a legacy local document merely because B2 is empty.
      if (await this.store.hasBinding('restricted', checked)) return;
      if (
        this.config.get('B2_RECOVER_LOCAL_PENDING') !== 'true' ||
        !/^verification\/[^/]+\/[^/]+$/u.test(checked) ||
        (await new LocalDiskRestrictedStorageAdapter(this.config).head(checked))
      ) {
        throw new StorageFaultError('misconfigured');
      }
    }
    await this.store.reserve('restricted', checked);
  }

  async putObjectFromBuffer(
    input: Parameters<NonNullable<RestrictedObjectStoragePort['putObjectFromBuffer']>>[0],
  ) {
    if (input.body.length !== input.sizeBytes || !input.key.startsWith('financial-receipts/'))
      throw new Error('invalid-buffer');
    await this.store.write('restricted', restrictedKey(input.key), input);
  }

  async putObjectFromFile(input: Parameters<RestrictedObjectStoragePort['putObjectFromFile']>[0]) {
    await this.store.write('restricted', restrictedKey(input.key), input);
  }

  async head(key: string) {
    const head = await this.store.head('restricted', restrictedKey(key), 1);
    return head ? { sizeBytes: head.sizeBytes } : null;
  }

  async openReadStream(key: string, expected?: RestrictedReadExpectation) {
    const stream = await this.store.read('restricted', restrictedKey(key), expected?.sizeBytes);
    if (!stream) throw new Error('restricted-object-unavailable');
    return stream;
  }

  deleteObject(key: string) {
    return this.store.erase('restricted', restrictedKey(key));
  }

  async eraseObject(key: string): Promise<RestrictedErasureReceipt> {
    if (!key.startsWith('verification/')) throw new Error('restricted-erasure-invalid-namespace');
    await this.deleteObject(key);
    return { scope: 'PRIMARY_OBJECT_AND_VERSIONS', verifiedAbsent: true };
  }

  close() {
    this.store.close();
  }
  onModuleDestroy() {
    this.close();
  }
}
