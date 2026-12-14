/* eslint-disable @typescript-eslint/no-require-imports -- Gated integration imports must not open Prisma when RUN_DB_INTEGRATION is unset. */
import {
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { APP_FILTER, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@homeservicemarketplace/database';
import type { ProviderPortfolioItem } from '@homeservicemarketplace/contracts';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';

import type { PresignedUpload } from '../../src/infrastructure/storage/storage.port';
import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';
import { makeTestSecret } from '../support/test-secrets';

// Real HTTP parser, controllers, authorization predicates, Postgres and files.
// Only session/role/CSRF authentication is a test double; the provider
// capability guard, reservation, image decoder and moderation read gate are real.
const d = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(120_000);

let currentUser: { id: string } | null = null;
class SessionFixtureGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!currentUser) throw new UnauthorizedException();
    context.switchToHttp().getRequest().user = currentUser;
    return true;
  }
}
class PassFixtureGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

d('Provider portfolio HTTP lifecycle with real local storage and Postgres', () => {
  const P = fixturePrefix('portfolio-local-http');
  const OWNER = `${P}owner`;
  const OTHER = `${P}other`;
  const PROFILE = `${P}profile`;
  const OTHER_PROFILE = `${P}other-profile`;
  const base = '/v1/me/provider/portfolio';
  let prisma: PrismaClient;
  let app: INestApplication;
  let storageRoot: string;
  let values: Record<string, unknown>;
  let imageBytes: Buffer[];
  let lock: HeldLock | undefined;

  async function cleanupItems(): Promise<void> {
    await prisma.providerPortfolioItem.deleteMany({
      where: { providerProfileId: { in: [PROFILE, OTHER_PROFILE] } },
    });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { in: [OWNER, OTHER] } } });
  }

  async function cleanupFixtures(): Promise<void> {
    await cleanupItems();
    await prisma.providerProfile.deleteMany({ where: { id: { in: [PROFILE, OTHER_PROFILE] } } });
    await prisma.user.deleteMany({ where: { id: { in: [OWNER, OTHER] } } });
  }

  function localPath(url: string): string {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  }

  async function uploadAndAttach(bytes: Buffer, title: string) {
    const response = await request(app.getHttpServer())
      .post('/v1/media/presigned-url')
      .send({
        purpose: 'portfolio',
        items: [{ contentType: 'image/png', sizeBytes: bytes.length }],
      })
      .expect(200);
    const upload = response.body.items[0] as PresignedUpload;
    const storageKey = new URL(upload.fileUrl).pathname.slice('/v1/media/files/'.length);
    const reserved = await prisma.mediaAsset.findUniqueOrThrow({ where: { storageKey } });
    expect(reserved.ownerUserId).toBe(OWNER);
    expect(reserved.uploadCompletedAt).toBeNull();
    await request(app.getHttpServer())
      .put(localPath(upload.uploadUrl))
      .set('Content-Type', 'image/png')
      .set('If-None-Match', '*')
      .send(bytes)
      .expect(204);
    expect(await readFile(join(storageRoot, storageKey))).toEqual(bytes);
    // Uploading bytes alone grants no public read, even when the key is known.
    await request(app.getHttpServer()).get(localPath(upload.fileUrl)).expect(404);
    const attached = await request(app.getHttpServer())
      .post(base)
      .send({
        storageKey,
        contentType: 'image/png',
        sizeBytes: bytes.length,
        publicationRightAck: true,
        title,
      })
      .expect(200);
    const item = attached.body as ProviderPortfolioItem;
    expect(item.moderationState).toBe('PENDING');
    expect(item.media.url).toBe(`${base}/${item.id}/media`);
    expect(
      (await prisma.mediaAsset.findUniqueOrThrow({ where: { storageKey } })).uploadCompletedAt,
    ).not.toBeNull();
    return { item, upload, storageKey };
  }

  async function expectOwnerBytes(item: ProviderPortfolioItem, bytes: Buffer): Promise<void> {
    const response = await request(app.getHttpServer())
      .get(item.media.url)
      .expect(200)
      .expect('Content-Type', /image\/png/)
      .expect('Cache-Control', 'private, no-store');
    expect(response.body).toEqual(bytes);
  }

  beforeAll(async () => {
    lock = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle', mode: 'shared' },
      { resource: 'mediaAssets', mode: 'shared' },
    ]);
    prisma = (
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database')
    ).prisma;
    storageRoot = await mkdtemp(join(tmpdir(), 'hsm-portfolio-local-http-'));
    const { default: sharp } = await import('sharp');
    imageBytes = await Promise.all(
      ['#235a62', '#794315'].map((background) =>
        sharp({ create: { width: 3, height: 2, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );

    const { AppConfigService } = require('../../src/config/app-config.service');
    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { buildRequestBodyParser } = require('../../src/infrastructure/http/request-body');
    const { privateApiCacheControl } = require('../../src/infrastructure/http/cache-control');
    const {
      LocalDiskStorageAdapter,
    } = require('../../src/infrastructure/storage/local-disk-storage.adapter');
    const { STORAGE_PORT } = require('../../src/infrastructure/storage/storage.port');
    const { MediaController } = require('../../src/modules/media/media.controller');
    const {
      PublicMediaLedgerService,
    } = require('../../src/modules/media/public-media-ledger.service');
    const { PortfolioMediaService } = require('../../src/modules/media/portfolio-media.service');
    const { PublicMediaReadService } = require('../../src/modules/media/public-media-read.service');
    const { RequestMediaService } = require('../../src/modules/media/request-media.service');
    const {
      ProviderPortfolioController,
    } = require('../../src/modules/provider/portfolio/provider-portfolio.controller');
    const {
      ProviderPortfolioService,
    } = require('../../src/modules/provider/portfolio/provider-portfolio.service');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const {
      ProviderCapabilityGuard,
    } = require('../../src/modules/provider/guards/provider-capability.guard');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { RolesGuard } = require('../../src/modules/iam/authorization/guards/roles.guard');

    values = {
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: storageRoot,
      PUBLIC_API_URL: 'http://localhost:4000',
      JWT_ACCESS_SECRET: makeTestSecret('portfolio-local-http'),
      WORK_ACCESS_ENFORCED: true,
      VERIFICATION_ENFORCED: true,
    };
    const config = { get: (key: string) => values[key], isProduction: false };
    const unexpected = () => {
      throw new Error('This fixture only accepts portfolio requests.');
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController, ProviderPortfolioController],
      providers: [
        LocalDiskStorageAdapter,
        { provide: STORAGE_PORT, useExisting: LocalDiskStorageAdapter },
        PublicMediaLedgerService,
        PortfolioMediaService,
        ProviderPortfolioService,
        ProviderCapabilityService,
        ProviderCapabilityGuard,
        PlatformSettingRepository,
        TransactionRunner,
        Reflector,
        { provide: PrismaService, useValue: { client: prisma } },
        { provide: AppConfigService, useValue: config },
        { provide: RequestMediaService, useValue: { reserve: unexpected, finalize: unexpected } },
        { provide: PublicMediaReadService, useValue: { openPublic: unexpected } },
        { provide: APP_FILTER, useValue: new AllExceptionsFilter(config) },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(SessionFixtureGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassFixtureGuard)
      .overrideGuard(RolesGuard)
      .useClass(PassFixtureGuard)
      .compile();
    app = moduleRef.createNestApplication({ logger: false, bodyParser: false });
    app.use(privateApiCacheControl);
    app.use(buildRequestBodyParser());
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await cleanupFixtures();
    for (const [id, profileId] of [
      [OWNER, PROFILE],
      [OTHER, OTHER_PROFILE],
    ]) {
      await prisma.user.create({
        data: {
          id,
          email: `${id}@portfolio-local.invalid`,
          firstName: 'Portfolio',
          lastName: 'Test',
          status: 'ACTIVE',
        },
      });
      await prisma.providerProfile.create({
        data: {
          id: profileId,
          userId: id,
          displayName: 'Portfolio local test provider',
          initials: 'PT',
          status: 'ACTIVE',
          onboardingState: 'ACCEPTED',
          standingState: 'GOOD',
          verificationState: 'UNVERIFIED',
        },
      });
    }
  });

  beforeEach(async () => {
    currentUser = { id: OWNER };
    await cleanupItems();
    await rm(storageRoot, { recursive: true, force: true });
    await mkdir(storageRoot, { recursive: true });
  });

  afterAll(async () => {
    try {
      if (prisma) await cleanupFixtures();
    } finally {
      await app?.close();
      await prisma?.$disconnect();
      await lock?.release();
      if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
    }
  });

  it('uploads two consecutive images, persists their gallery and serves exact owner bytes without making pending media public', async () => {
    const first = await uploadAndAttach(imageBytes[0], 'First work sample');
    const second = await uploadAndAttach(imageBytes[1], 'Second work sample');
    const page = await request(app.getHttpServer()).get(base).expect(200);
    expect(page.body.items.map((item: ProviderPortfolioItem) => item.id)).toEqual([
      first.item.id,
      second.item.id,
    ]);
    await expectOwnerBytes(first.item, imageBytes[0]);
    await expectOwnerBytes(second.item, imageBytes[1]);
    for (const uploaded of [first, second]) {
      await request(app.getHttpServer()).get(localPath(uploaded.upload.fileUrl)).expect(404);
    }
    currentUser = { id: OTHER };
    await request(app.getHttpServer()).get(first.item.media.url).expect(404);
    expect((await request(app.getHttpServer()).get(base).expect(200)).body.items).toEqual([]);
    currentUser = { id: OWNER };
    await request(app.getHttpServer())
      .put(localPath(first.upload.uploadUrl))
      .set('Content-Type', 'image/png')
      .send(imageBytes[0])
      .expect(409);
    await expectOwnerBytes(first.item, imageBytes[0]);
  });

  it('attaches a second work sample after a native checkout acquired two populated roots', async () => {
    const { ensureLocalRootMarker } = require('../../src/infrastructure/storage/storage-root');
    const workspace = storageRoot;
    const api = join(workspace, 'apps', 'api');
    const original = { ...values };
    const cwd = jest.spyOn(process, 'cwd');
    try {
      await mkdir(api, { recursive: true });
      await writeFile(
        join(workspace, 'package.json'),
        JSON.stringify({ name: 'homeservicemarketplace' }),
      );
      await writeFile(join(workspace, 'pnpm-workspace.yaml'), 'packages: []');
      cwd.mockReturnValue(api);
      storageRoot = join(api, '.media-uploads');
      values.LOCAL_STORAGE_DIR = storageRoot;
      const previous = await uploadAndAttach(imageBytes[0], 'Previous sample');
      storageRoot = join(workspace, '.media-uploads');
      await ensureLocalRootMarker(storageRoot, 'public');
      Object.assign(values, {
        LOCAL_STORAGE_DIR: undefined,
        NATIVE_LOCAL_MEDIA: true,
        NODE_ENV: 'development',
        APP_ENV: 'dev',
      });
      const current = await uploadAndAttach(imageBytes[1], 'New sample');
      await expectOwnerBytes(previous.item, imageBytes[0]);
      await expectOwnerBytes(current.item, imageBytes[1]);
      currentUser = { id: OTHER };
      await request(app.getHttpServer()).get(previous.item.media.url).expect(404);
      await request(app.getHttpServer()).get(current.item.media.url).expect(404);
    } finally {
      cwd.mockRestore();
      storageRoot = workspace;
      values = original;
    }
  });

  it('resolves an earlier optional reminder once after saving from an accepted profile', async () => {
    const incident = await prisma.technicalIncident.create({
      data: {
        fingerprint: P,
        title: 'Synthetic image outage',
        route: '/v1/media/presigned-url',
        code: 'DEPENDENCY_UNAVAILABLE',
      },
    });
    try {
      await prisma.providerOnboardingDraft.create({
        data: {
          providerProfileId: PROFILE,
          currentStep: 'PORTFOLIO',
          policyVersion: 'p1',
          version: 3,
        },
      });
      const reminder = await prisma.providerOnboardingDeferral.create({
        data: { providerProfileId: PROFILE, taskId: 'PORTFOLIO', incidentId: incident.id },
      });
      await uploadAndAttach(imageBytes[0], 'Later photo');
      expect(
        await prisma.providerOnboardingDeferral.findUniqueOrThrow({ where: { id: reminder.id } }),
      ).toMatchObject({ resolvedAt: expect.any(Date) });
      await uploadAndAttach(imageBytes[1], 'Another photo');
      expect(
        await prisma.providerOnboardingDraft.findUniqueOrThrow({
          where: { providerProfileId: PROFILE },
        }),
      ).toMatchObject({ version: 4 });
    } finally {
      await prisma.providerOnboardingDeferral.deleteMany({ where: { incidentId: incident.id } });
      await prisma.providerOnboardingDraft.deleteMany({ where: { providerProfileId: PROFILE } });
      await prisma.technicalIncident.delete({ where: { id: incident.id } });
    }
  });

  it('reports truly missing bytes as 404, preserves the editable item and recovers through a fresh upload', async () => {
    const lost = await uploadAndAttach(imageBytes[0], 'Lost work sample');
    await rm(join(storageRoot, lost.storageKey));
    const missing = await request(app.getHttpServer())
      .get(lost.item.media.url)
      .expect(404)
      .expect('Cache-Control', 'private, no-store');
    expect(missing.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(missing.body)).not.toContain(storageRoot);
    expect(JSON.stringify(missing.body)).not.toContain(lost.storageKey);
    expect(
      (await request(app.getHttpServer()).get(base).expect(200)).body.items.map(
        (item: ProviderPortfolioItem) => item.id,
      ),
    ).toEqual([lost.item.id]);
    await request(app.getHttpServer()).delete(`${base}/${lost.item.id}`).expect(204);
    const replacement = await uploadAndAttach(imageBytes[1], 'Replacement work sample');
    expect(replacement.item.id).not.toBe(lost.item.id);
    await expectOwnerBytes(replacement.item, imageBytes[1]);
    await request(app.getHttpServer()).get(lost.item.media.url).expect(404);
    expect(
      (await request(app.getHttpServer()).get(base).expect(200)).body.items.map(
        (item: ProviderPortfolioItem) => item.id,
      ),
    ).toEqual([replacement.item.id]);
    await request(app.getHttpServer()).get(localPath(replacement.upload.fileUrl)).expect(404);
  });

  it('requires an authenticated owner before exposing the gallery or its private bytes', async () => {
    const uploaded = await uploadAndAttach(imageBytes[0], 'Private work sample');
    currentUser = null;
    await request(app.getHttpServer()).get(base).expect(401);
    await request(app.getHttpServer()).get(uploaded.item.media.url).expect(401);
    await request(app.getHttpServer())
      .post('/v1/media/presigned-url')
      .send({
        purpose: 'portfolio',
        items: [{ contentType: 'image/png', sizeBytes: imageBytes[0].length }],
      })
      .expect(401);
    await request(app.getHttpServer()).get(localPath(uploaded.upload.fileUrl)).expect(404);
  });
});
