import { Inject, Injectable, Logger, StreamableFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RESTRICTED_OBJECT_STORAGE,
  type RestrictedObjectStoragePort,
} from '../../infrastructure/storage/restricted-object-storage.port';
import { detectMediaType } from '../../infrastructure/storage/media-signature';
import { AppError } from '../../shared/errors/app-error';

export type PhotoUpload = { mimetype: string; buffer: Buffer };
export type PhotoRecord = { objectKey: string; sizeBytes: number; digest: string };
const limit = 5 * 1024 * 1024;
export const MessageUpload = FileInterceptor('photo', {
  limits: { fileSize: limit, files: 1, parts: 4, fields: 2, fieldSize: 16_000 },
});

export function photoDigest(file?: PhotoUpload) {
  if (!file) return undefined;
  if (
    !Buffer.isBuffer(file.buffer) ||
    !file.buffer.length ||
    file.buffer.length > limit ||
    (file.mimetype !== 'image/png' && file.mimetype !== 'image/jpeg') ||
    detectMediaType(file.buffer, file.mimetype) !== file.mimetype
  )
    throw new AppError('VALIDATION_ERROR', 'Invalid chat photo.', 400);
  return createHash('sha256').update(file.buffer).digest('hex');
}

@Injectable()
export class MessagePhotos {
  private readonly logger = new Logger(MessagePhotos.name);
  constructor(
    @Inject(RESTRICTED_OBJECT_STORAGE) private readonly storage: RestrictedObjectStoragePort,
  ) {}

  async save(file: PhotoUpload, digest: string): Promise<PhotoRecord> {
    const sharp = (await import('sharp')).default;
    // Fully decode, strip EXIF (including GPS), bound pixels and re-encode.
    const bytes = await sharp(file.buffer, { limitInputPixels: 16_000_000, failOn: 'warning' })
      .rotate()
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toBuffer()
      .catch(() => {
        throw new AppError('VALIDATION_ERROR', 'Invalid chat photo.', 400);
      });
    const objectKey = 'chat-photos/' + randomUUID() + '.jpg';
    const directory = await mkdtemp(join(tmpdir(), 'hsm-photo-'));
    const sourcePath = join(directory, 'image');
    try {
      await writeFile(sourcePath, bytes, { mode: 0o600, flag: 'wx' });
      await this.storage.reserveObject?.(objectKey);
      await this.storage.putObjectFromFile({
        key: objectKey,
        sourcePath,
        sizeBytes: bytes.length,
        contentType: 'image/jpeg',
      });
      return { objectKey, sizeBytes: bytes.length, digest };
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }

  async discard(photo: PhotoRecord) {
    await this.storage
      .deleteObject(photo.objectKey)
      .catch(() => this.logger.error('Chat photo cleanup failed'));
  }

  async read(photo: PhotoRecord) {
    const stream = await this.storage.openReadStream(photo.objectKey, {
      sizeBytes: photo.sizeBytes,
    });
    return new StreamableFile(stream, { type: 'image/jpeg', length: photo.sizeBytes });
  }
}
