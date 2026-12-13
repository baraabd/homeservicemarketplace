import { AppConfigService } from '../../config/app-config.service';
import { portfolioOwnerRef } from '../provider/portfolio/portfolio-policy';
import {
  AVATAR_KEY_PREFIX,
  AvatarPolicyError,
  assertAvatarContentType,
  avatarOwnerRef,
} from '../provider/onboarding/avatar/avatar-policy';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createReadStream } from 'node:fs';
import { randomUUID } from 'node:crypto';

import {
  LocalDiskStorageAdapter,
  validateKey,
} from '../../infrastructure/storage/local-disk-storage.adapter';
import { PublicMediaLedgerService } from './public-media-ledger.service';
import {
  STORAGE_PORT,
  StoragePort,
  PresignedUpload,
} from '../../infrastructure/storage/storage.port';
import {
  ALLOWED_CONTENT_TYPES,
  ContentType,
  extensionForContentType,
} from '../../infrastructure/storage/content-type';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { CurrentUser } from '../iam/authentication/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../iam/authentication/types/authenticated-user';
import { Public } from '../iam/authentication/decorators/public.decorator';
import { AppError } from '../../shared/errors/app-error';
import {
  StorageFaultError,
  storageFaultEvent,
  classifyStorageFault,
} from '../../infrastructure/storage/storage-diagnostics';
import { PresignUploadRequestDto } from './dto/presign-upload.dto';
import { isRestrictedKey } from '../provider/verification/media/evidence-keys';
import {
  isPortfolioStorageKey,
  PORTFOLIO_STAGING_PREFIX,
} from '../../infrastructure/storage/portfolio-storage-policy';
import { PortfolioMediaService } from './portfolio-media.service';
import { servePortfolioMedia } from './serve-portfolio-media';
import { PublicMediaReadService } from './public-media-read.service';
import { servePublicMedia } from './serve-public-media';
import { streamMediaResponse } from './stream-media-response';
import { assertPublishableContentType } from '../provider/portfolio/portfolio-policy';
import { FinalizeRequestAttachmentsDto } from './dto/finalize-request-attachments.dto';
import {
  FinalizedRequestAttachment,
  PresignedRequestAttachment,
  RequestMediaService,
} from './request-media.service';

// Sprint 7.x — media upload pipeline.
//
// Three routes, three jobs:
//
//   POST /v1/media/presigned-url  (auth required)
//     The frontend calls this BEFORE the binary upload. The body lists
//     each file's content type + size. We synthesise a server-side key
//     for each, ask the StoragePort to presign a PUT URL, and return
//     `{ uploadUrl, fileUrl, expiresAt }` per item. The frontend then
//     PUTs each File directly to its uploadUrl in parallel.
//
//   PUT  /v1/media/uploads/:key  (signature-required, no JWT)
//     ONLY used by the local-disk backend. The presigned URL carries
//     an HMAC-signed `?sig=...&exp=...&ct=...&sz=...` query string
//     that this route validates before writing the binary to disk. JWT
//     auth is intentionally NOT required — the presigned URL IS the
//     auth, exactly like S3. (When STORAGE_DRIVER=s3 the browser PUTs
//     hit S3 directly and never reach this route.)
//
//   GET  /v1/media/files/:key  (public)
//     Public read of the uploaded blob. ServiceRequest.mediaUrls[] is a
//     server-written projection of claimed MediaAsset rows (R06); its
//     values resolve here for the local backend.
//     S3_PUBLIC_BASE_URL can point here to read published avatars/requests
//     from a private S3 origin after checking their live publication records.
//     Both backends produce URLs usable by the provider's <img> tag.
//
// Size cap + content-type whitelist come from
// apps/api/src/infrastructure/storage/content-type.ts (single source
// of truth; the DTO's @IsIn + @Max wire to those constants).

@Controller({ path: 'media', version: '1' })
export class MediaController {
  private readonly log = new Logger(MediaController.name);

  constructor(
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly local: LocalDiskStorageAdapter,
    private readonly config: AppConfigService,
    private readonly ledger: PublicMediaLedgerService,
    private readonly portfolioMedia: PortfolioMediaService,
    private readonly requestMedia: RequestMediaService,
    private readonly publicMedia: PublicMediaReadService,
  ) {}

  // ─── Presign batch ───────────────────────────────────────────────────────

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Post('presigned-url')
  @HttpCode(HttpStatus.OK)
  async presignUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: PresignUploadRequestDto,
  ): Promise<{ items: Array<PresignedUpload | PresignedRequestAttachment> }> {
    // Synthesise a server-side key per item. We never use the
    // caller's filename — the extension is derived from the
    // validated contentType.
    const items = await Promise.all(
      body.items.map(async (item) => {
        const ext = extensionForContentType(item.contentType as ContentType);
        // Sprint 9B.10 — namespace by purpose, from a WHITELIST. Portfolio
        // media is public and permanent; request media is public and tied to a
        // job. Separate prefixes let a cleanup job, a bucket policy and a CDN
        // rule scope to one without parsing anything, and let the portfolio
        // route refuse a key that did not come from its own namespace.
        //
        // Note what is NOT here: the caller's filename, and any caller-supplied
        // prefix. The purpose selects between two server-owned constants.
        // Portfolio keys carry an OPAQUE owner ref, because a portfolio image
        // URL is public: it is handed to every customer who views the gallery,
        // and a raw user id in that URL publishes an internal identifier that
        // correlates the provider across every other surface.
        //
        // Request media is reserved by RequestMediaService (R06), which mints
        // its key under an opaque owner ref too. URLs already stored on older
        // requests keep resolving: only newly minted keys use the new layout.
        if (body.purpose === 'portfolio') {
          try {
            assertPublishableContentType(item.contentType);
          } catch {
            throw new AppError(
              'VALIDATION_ERROR',
              'Portfolio uploads must be supported images.',
              400,
            );
          }
          const ref = portfolioOwnerRef(user.id, String(this.config.get('JWT_ACCESS_SECRET')));
          const portfolioKey = `${PORTFOLIO_STAGING_PREFIX}${ref}/${randomUUID()}.${ext}`;
          // Sprint 09B.29 Phase 4 — the row exists BEFORE the URL does.
          //
          // An upload abandoned between the PUT and the attach used to leave an
          // object nothing could find. Reserving first means the sweep can
          // retire it even if the client never comes back. Awaited, so a
          // ledger failure refuses the upload rather than authorising an
          // object we cannot account for.
          await this.ledger.reserve({
            userId: user.id,
            storageKey: portfolioKey,
            contentType: item.contentType,
            sizeBytes: item.sizeBytes,
          });
          try {
            return await this.storage.presignUpload({
              key: portfolioKey,
              contentType: item.contentType as ContentType,
              sizeBytes: item.sizeBytes,
            });
          } catch (error) {
            throw this.uploadStorageUnavailable(error, portfolioKey, 'portfolio-staging');
          }
        }
        // Sprint 9B.17 — avatars. Their own namespace, an opaque owner ref for
        // the same reason the portfolio has one (an avatar URL is handed out
        // even more widely), and an allowlist NARROWER than the shared one:
        // a profile photo is an image, so refusing video here means the
        // finalize step is not the first thing to notice.
        //
        // Refused at presign AND re-checked against the stored bytes at
        // finalize. This is the cheap check that keeps a pointless upload from
        // happening; it is not the one that decides what gets linked.
        if (body.purpose === 'avatar') {
          // Mapped here rather than left to bubble: an AvatarPolicyError is not
          // an AppError, so an uncaught one would leave the filter to render a
          // 500 for what is plainly a bad request.
          try {
            assertAvatarContentType(item.contentType);
          } catch (err) {
            throw new AppError('VALIDATION_ERROR', (err as Error).message, 400, {
              reason: (err as AvatarPolicyError).code,
            });
          }
          const ref = avatarOwnerRef(user.id, String(this.config.get('JWT_ACCESS_SECRET')));
          const avatarKey = `${AVATAR_KEY_PREFIX}${ref}/${randomUUID()}.${ext}`;
          // Reserved before the URL, for the same reason as the portfolio
          // branch above: an avatar abandoned mid-upload was previously
          // invisible to every query.
          await this.ledger.reserve({
            userId: user.id,
            storageKey: avatarKey,
            contentType: item.contentType,
            sizeBytes: item.sizeBytes,
          });
          try {
            return await this.storage.presignUpload({
              key: avatarKey,
              contentType: item.contentType as ContentType,
              sizeBytes: item.sizeBytes,
            });
          } catch (error) {
            throw this.uploadStorageUnavailable(error, avatarKey, 'public');
          }
        }
        // R06 — request attachments are reserved like every other public
        // upload. The response carries the asset id; request creation
        // accepts asset ids only and never a URL.
        return this.requestMedia.reserve(user.id, {
          contentType: item.contentType as ContentType,
          sizeBytes: item.sizeBytes,
        });
      }),
    );
    this.log.log({ msg: 'media.presigned', userId: user.id, count: items.length });
    return { items };
  }

  /** Preserve a bounded diagnostic when presigning fails. The former catch
   * erased the difference between a wrong root, denied writes and an outage;
   * neither the operator nor the client could act on the resulting 503. */
  private uploadStorageUnavailable(
    error: unknown,
    key: string,
    namespace: 'public' | 'portfolio-staging',
  ): AppError {
    const outcome = classifyStorageFault(error);
    this.log.error(storageFaultEvent({ operation: 'prepare', namespace, key, err: error }));
    const reason =
      outcome === 'misconfigured'
        ? 'MEDIA_STORAGE_MISCONFIGURED'
        : outcome === 'denied'
          ? 'MEDIA_STORAGE_ACCESS_DENIED'
          : 'MEDIA_STORAGE_UNAVAILABLE';
    return new AppError(
      'DEPENDENCY_UNAVAILABLE',
      'Photo upload storage is temporarily unavailable. Please try again later.',
      503,
      { reason },
    );
  }

  // ─── Request attachment finalize (R06) ──────────────────────────────────
  //
  // Called after the browser PUTs the bytes. The server reads each stored
  // object back and verifies it against its reservation. Only a finalized
  // asset can be claimed by `POST /v1/me/requests`.

  @UseGuards(JwtAuthGuard, CsrfGuard)
  @Post('request-attachments/finalize')
  @HttpCode(HttpStatus.OK)
  async finalizeRequestAttachments(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: FinalizeRequestAttachmentsDto,
  ): Promise<{ items: FinalizedRequestAttachment[] }> {
    return { items: await this.requestMedia.finalize(user.id, body.assetIds) };
  }

  // ─── Local-disk PUT acceptor ────────────────────────────────────────────
  //
  // @Public — JWT auth is not required; the presigned URL's HMAC
  // signature IS the auth (mirrors S3). The CsrfGuard is also off
  // for the same reason: presigned PUT is its own auth model.
  //
  // express.raw() is wired on this route in main.ts so `req.body` is
  // a Buffer of the request bytes regardless of Content-Type.

  @Public()
  @Put('uploads/*')
  @HttpCode(HttpStatus.NO_CONTENT)
  async acceptUpload(
    @Req() req: Request,
    @Headers('content-type') actualContentType: string | undefined,
    @Query('sig') sig: unknown,
    @Query('exp') exp: unknown,
    @Query('ct') ct: unknown,
    @Query('sz') sz: unknown,
  ): Promise<void> {
    // Recover the key from the request URL — Nest's wildcard `*`
    // matching is unreliable across versions, so we slice the prefix
    // off req.path manually. Decoded segments preserve the original
    // synthesised key.
    const prefix = '/v1/media/uploads/';
    const idx = req.path.indexOf(prefix);
    const rawKey = idx >= 0 ? req.path.slice(idx + prefix.length) : '';
    let key: string;
    try {
      key = decodeURIComponent(rawKey);
      validateKey(key);
    } catch {
      throw new AppError('VALIDATION_ERROR', 'Upload rejected.', 400);
    }

    // Sprint 9B — the write half of the same boundary (docs/adr/0009 §3).
    //
    // This route's auth IS the HMAC signature, so a key that the presign
    // endpoint would never mint cannot normally appear here. Refusing anyway
    // means an attacker who ever obtains a signing capability still cannot
    // write INTO the restricted namespace and have a reviewer read it as
    // evidence — which would be evidence forgery, not just a file upload.
    if (isRestrictedKey(key)) {
      this.log.warn({ msg: 'media.public.restricted_key_write_refused' });
      throw new AppError('VALIDATION_ERROR', 'Upload rejected.', 400);
    }

    // Each presign parameter must be exactly one string. A repeated
    // parameter (`?sig=a&sig=b`) arrives as an array, and must not reach
    // the signature comparison or the number parsing as anything else.
    if (
      !isPresignParam(sig) ||
      !isPresignParam(exp) ||
      !isPresignParam(ct) ||
      !isPresignParam(sz)
    ) {
      throw new AppError('VALIDATION_ERROR', 'Missing presign parameters.', 400);
    }
    if (!(ALLOWED_CONTENT_TYPES as readonly string[]).includes(ct)) {
      throw new AppError('VALIDATION_ERROR', 'Disallowed content type.', 400);
    }
    const sizeBytes = Number(sz);
    const expSeconds = Number(exp);
    if (
      !/^\d+$/u.test(sz) ||
      !/^\d+$/u.test(exp) ||
      !Number.isSafeInteger(sizeBytes) ||
      !Number.isSafeInteger(expSeconds)
    ) {
      throw new AppError('VALIDATION_ERROR', 'Invalid presign parameters.', 400);
    }

    const body = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(body)) {
      throw new AppError('VALIDATION_ERROR', 'Upload body missing.', 400);
    }

    try {
      const target = ['s3', 'b2'].includes(this.config.get('STORAGE_DRIVER'))
        ? this.storage
        : this.local;
      if (!target.acceptUpload) throw new StorageFaultError('misconfigured');
      await target.acceptUpload({
        key,
        sig,
        exp: expSeconds,
        contentType: ct,
        sizeBytes,
        body,
        actualContentType: actualContentType ?? null,
      });
    } catch (err) {
      if (err instanceof StorageFaultError)
        throw new AppError(
          'DEPENDENCY_UNAVAILABLE',
          'Upload storage is temporarily unavailable.',
          503,
          {
            reason:
              err.outcome === 'misconfigured'
                ? 'MEDIA_STORAGE_MISCONFIGURED'
                : 'MEDIA_STORAGE_UNAVAILABLE',
          },
        );
      const reason = (err as Error).message;
      // Map adapter signals to safe HTTP shapes. Internals never reach
      // the wire.
      if (reason === 'expired' || reason === 'signature-mismatch') {
        throw new AppError('UNAUTHORIZED', 'Upload URL invalid or expired.', 401);
      }
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new AppError('CONFLICT', 'That upload has already been stored.', 409);
      }
      if (
        reason === 'content-type-mismatch' ||
        reason === 'size-mismatch' ||
        reason === 'invalid-key' ||
        reason === 'path-escape'
      ) {
        throw new AppError('VALIDATION_ERROR', 'Upload rejected.', 400);
      }
      this.log.error(storageFaultEvent({ operation: 'write', namespace: 'public', key, err }));
      throw new AppError('INTERNAL_ERROR', 'Could not store upload.', 500);
    }
  }

  // ─── Public media GET serve ────────────────────────────────────────────

  @Public()
  @Get('files/*')
  async serveFile(@Req() req: Request, @Res() res: Response): Promise<void> {
    const prefix = '/v1/media/files/';
    const idx = req.path.indexOf(prefix);
    const rawKey = idx >= 0 ? req.path.slice(idx + prefix.length) : '';
    let key: string;
    try {
      key = decodeURIComponent(rawKey);
      validateKey(key);
    } catch {
      throw new AppError('NOT_FOUND', 'File not found.', 404);
    }

    // This route is @Public(), unauthenticated. The legacy local-disk path
    // also caches immutable bytes. Identity evidence must be unreachable
    // through either storage backend (docs/adr/0009 §3).
    //
    // Restricted objects already live in a separate bucket/root, so in a
    // correctly configured deployment this branch is unreachable. It exists
    // for the deployment that is NOT correctly configured — a shared root, a
    // copied env file — where configuration alone would silently serve a
    // passport to the internet with a one-year cache header.
    //
    // 404, not 403: a distinguishable response would confirm to an
    // unauthenticated prober that a given case id exists.
    if (isRestrictedKey(key)) {
      this.log.warn({ msg: 'media.public.restricted_key_refused' });
      throw new AppError('NOT_FOUND', 'File not found.', 404);
    }

    // Invalid keys inside a protected namespace must never fall through to
    // generic public storage, even when they fail the portfolio classifier.
    if (key.startsWith(PORTFOLIO_STAGING_PREFIX) || key.startsWith('portfolio/')) {
      if (!isPortfolioStorageKey(key)) {
        throw new AppError('NOT_FOUND', 'File not found.', 404);
      }
      await servePortfolioMedia(res, await this.portfolioMedia.openPublic(key));
      return;
    }

    if (['s3', 'b2'].includes(this.config.get('STORAGE_DRIVER'))) {
      await servePublicMedia(res, await this.publicMedia.openPublic(key));
      return;
    }

    let absPath: string;
    try {
      absPath = this.local.absolutePathForKey(key);
    } catch (error) {
      if (error instanceof StorageFaultError)
        throw new AppError(
          'DEPENDENCY_UNAVAILABLE',
          'Media storage is temporarily unavailable. Please try again.',
          503,
        );
      throw new AppError('NOT_FOUND', 'File not found.', 404);
    }
    let exists: boolean;
    try {
      exists = await this.local.fileExists(key);
    } catch (error) {
      if (!(error instanceof StorageFaultError)) throw error;
      throw new AppError(
        'DEPENDENCY_UNAVAILABLE',
        'Media storage is temporarily unavailable. Please try again.',
        503,
      );
    }
    if (!exists) throw new AppError('NOT_FOUND', 'File not found.', 404);

    // Stream the file. Cache-Control is conservative: media bytes are
    // immutable (object keys are random UUIDs) so we set a long max-age
    // + immutable so CDN / browser caches can hold them indefinitely.
    await streamMediaResponse(res, createReadStream(absPath), {
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  }
}

/** One non-empty query value. Express parses a repeated parameter into an
 *  array and `a[b]=c` into an object; neither is a presign parameter. */
function isPresignParam(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}
