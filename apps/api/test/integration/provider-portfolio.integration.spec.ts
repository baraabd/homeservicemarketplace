/* eslint-disable @typescript-eslint/no-require-imports --
 * Lazy Prisma require: with RUN_DB_INTEGRATION unset this spec is skipped, and
 * a top-level import would still open the client's pool on every hermetic run.
 */

export {};

import { Test } from '@nestjs/testing';
import { APP_FILTER, Reflector } from '@nestjs/core';
import { CanActivate, ExecutionContext, INestApplication, VersioningType } from '@nestjs/common';
import request from 'supertest';
import { Readable } from 'node:stream';

import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

// Sprint 9B.10 — the provider portfolio over real HTTP against a real database.
//
// docs/sprint-09b10/PROVIDER_PORTFOLIO.md
//
// The guard, the capability service, the settings and the rows are all real.
//
// THE ASSERTION THIS SUITE EXISTS FOR
//
// Portfolio media is PUBLIC and verification evidence is RESTRICTED. They share
// one MediaAsset table, so the only thing keeping a provider's identity
// documents out of the public marketplace is code — and code is what tests are
// for. Every direction is covered here: attaching evidence, moving evidence,
// re-using an evidence key, and deleting a portfolio item in a way that could
// touch an evidence row.
//
// Gated by RUN_DB_INTEGRATION=1.

const shouldRun = process.env.RUN_DB_INTEGRATION === '1';
const d = shouldRun ? describe : describe.skip;

jest.setTimeout(180_000);

let currentUser: { id: string } | null = null;

class StubJwtGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (!currentUser) return false;
    ctx.switchToHttp().getRequest().user = currentUser;
    return true;
  }
}
class PassGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

d('Provider portfolio (real guard, real Postgres)', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any;
  let app: INestApplication;
  let http: any;
  let logLines: unknown[];
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const P = fixturePrefix('portfolio');
  const OWNER = `${P}owner`;
  const OTHER = `${P}other`;
  const PP = `${P}pp`;
  const PP2 = `${P}pp2`;
  const CATEGORY = `${P}cat`;
  let locks: HeldLock | undefined;
  const base = '/v1/me/provider/portfolio';
  const list = () => request(http).get(base);
  /**
   * Reserve a key for the CURRENT user, exactly as `POST /media/presigned-url`
   * does, then attach it.
   *
   * Sprint 09B.29 Phase 4. `create` used to post a key the server had never
   * issued, and the endpoint accepted it — which is the hole the reservation
   * ledger closes (O-4). Reserving here keeps every assertion in this file
   * about what it was about, instead of turning the whole suite into repeated
   * proof of the one new refusal. That refusal has its own test below.
   *
   * Unconditional: keys that fail the namespace check are rejected before the
   * claim is even attempted, so reserving one changes nothing about those
   * cases, and an unused reservation row is torn down with the rest.
   */
  async function reserveKey(storageKey: unknown): Promise<void> {
    if (typeof storageKey !== 'string' || !currentUser) return;
    await prisma.mediaAsset.upsert({
      where: { storageKey },
      create: {
        visibility: 'PUBLIC',
        storageKey,
        declaredMimeType: 'image/jpeg',
        sizeBytes: 1024,
        ownerUserId: currentUser.id,
        uploadCompletedAt: null,
        uploadExpiresAt: new Date(Date.now() + 3_600_000),
      },
      update: {},
    });
  }

  const create = async (body: Record<string, unknown>) => {
    await reserveKey(body.storageKey);
    return request(http).post(base).send(body);
  };
  const patch = (id: string, body: Record<string, unknown>) =>
    request(http).patch(`${base}/${id}`).send(body);
  const reorder = (itemIds: string[]) => request(http).post(`${base}/reorder`).send({ itemIds });
  const remove = (id: string) => request(http).delete(`${base}/${id}`);

  let seq = 0;
  let fixtureImage: Buffer;
  const unavailableStorageKeys = new Set<string>();
  const corruptStorageKeys = new Set<string>();
  /** The opaque owner segment the presign step puts in a portfolio key.
   *  Computed the same way the server does — a public portfolio URL must never
   *  carry a raw user id, so the fixtures cannot use one either. */
  let ownerRef = '';
  let otherRef = '';
  const keyFor = (ref = ownerRef) => `portfolio-staging/${ref}/${P}img${(seq += 1)}.jpg`;
  const goodBody = (over: Record<string, unknown> = {}) => ({
    storageKey: keyFor(),
    contentType: 'image/jpeg',
    sizeBytes: 1024,
    publicationRightAck: true,
    ...over,
  });

  async function setLimits(maxItems: number, maxFileBytes: number): Promise<void> {
    for (const [key, value] of [
      ['provider_portfolio_max_items', maxItems],
      ['provider_portfolio_max_file_bytes', maxFileBytes],
    ] as const) {
      await prisma.platformSetting.upsert({
        where: { key },
        create: { key, value, updatedBy: OWNER },
        update: { value, updatedBy: OWNER },
      });
    }
  }

  async function cleanupItems(): Promise<void> {
    await prisma.providerPortfolioItem.deleteMany({
      where: { providerProfileId: { startsWith: P } },
    });
    await prisma.mediaAsset.deleteMany({ where: { ownerUserId: { startsWith: P } } });
  }

  async function cleanupFixtures(): Promise<void> {
    await cleanupItems();
    await prisma.auditEvent.deleteMany({ where: { userId: { startsWith: P } } });
    await prisma.providerProfile.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.serviceCategory.deleteMany({ where: { id: CATEGORY } });
    await prisma.platformSetting.deleteMany({
      where: { key: { startsWith: 'provider_portfolio_' } },
    });
  }

  beforeAll(async () => {
    // Sprint 09B.29 Phase 5B — taken as ONE SET, atomically.
    //
    // Acquiring these one after another is hold-and-wait: the second
    // acquisition can queue for up to the whole budget while the first is
    // already held, so every suite waiting on the first is blocked by a
    // suite that is doing no work. That is what took CI down — see
    // `acquireAdvisoryLocks` in test/support/db-isolation.ts.
    //
    // The set is sorted into the canonical order by the helper, so the
    // order written here cannot be wrong.
    locks = await acquireAdvisoryLocks([
      { resource: 'providerLifecycle' as const, mode: 'shared' as const },
      { resource: 'mediaAssets' as const, mode: 'exclusive' as const },
    ]);
    // LAST in the canonical order. EXCLUSIVE: this suite RUNS a global media sweep.

    const db =
      require('@homeservicemarketplace/database') as typeof import('@homeservicemarketplace/database');
    prisma = db.prisma;
    const { default: sharp } = await import('sharp');
    const encoded = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#226644' },
    })
      .jpeg()
      .toBuffer();
    fixtureImage = Buffer.concat([encoded, Buffer.alloc(1024 - encoded.byteLength)]);

    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const {
      ProviderCapabilityGuard,
    } = require('../../src/modules/provider/guards/provider-capability.guard');
    const {
      ProviderPortfolioController,
    } = require('../../src/modules/provider/portfolio/provider-portfolio.controller');
    const {
      ProviderPortfolioService,
    } = require('../../src/modules/provider/portfolio/provider-portfolio.service');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { RolesGuard } = require('../../src/modules/iam/authorization/guards/roles.guard');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const { STORAGE_PORT } = require('../../src/infrastructure/storage/storage.port');
    const { PortfolioMediaService } = require('../../src/modules/media/portfolio-media.service');
    const {
      AdminPortfolioController,
    } = require('../../src/modules/admin/portfolio/admin-portfolio.controller');
    const {
      AdminPortfolioService,
    } = require('../../src/modules/admin/portfolio/admin-portfolio.service');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');
    const {
      PermissionsGuard,
    } = require('../../src/modules/iam/authorization/guards/permissions.guard');

    const FLAGS: Record<string, unknown> = {
      WORK_ACCESS_ENFORCED: true,
      VERIFICATION_ENFORCED: true,
      JWT_ACCESS_SECRET: 'portfolio-test-secret',
    };
    const config = { get: (k: string) => FLAGS[k], isProduction: false };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProviderPortfolioController, AdminPortfolioController],
      providers: [
        ProviderPortfolioService,
        AdminPortfolioService,
        PermissionsGuard,
        {
          provide: PermissionResolverService,
          useValue: {
            resolveFreshForUser: async () => new Set(['portfolio:read', 'portfolio:review']),
          },
        },
        PortfolioMediaService,
        {
          provide: STORAGE_PORT,
          useValue: {
            readObjectHead: async (key: string) => {
              if (unavailableStorageKeys.has(key)) return null;
              const asset = await prisma.mediaAsset.findUnique({ where: { storageKey: key } });
              return asset
                ? { sizeBytes: asset.sizeBytes, head: new Uint8Array(fixtureImage.subarray(0, 16)) }
                : null;
            },
            readObjectStream: async (key: string) => {
              if (unavailableStorageKeys.has(key)) return null;
              const asset = await prisma.mediaAsset.findUnique({ where: { storageKey: key } });
              if (!asset) return null;
              if (corruptStorageKeys.has(key)) {
                const invalid = Buffer.alloc(1024);
                invalid.set([0xff, 0xd8, 0xff, 0xe0]);
                return Readable.from(invalid);
              }
              return Readable.from(fixtureImage);
            },
          },
        },
        ProviderCapabilityService,
        ProviderCapabilityGuard,
        PlatformSettingRepository,
        TransactionRunner,
        Reflector,
        { provide: PrismaService, useValue: { client: prisma, isReady: () => true } },
        { provide: AppConfigService, useValue: config },
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(StubJwtGuard)
      .overrideGuard(CsrfGuard)
      .useClass(PassGuard)
      .overrideGuard(RolesGuard)
      .useClass(PassGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    // The same ValidationPipe main.ts installs — without it the DTO decorators
    // are inert and every "refuses a bad body" assertion below would be a lie.
    const { ValidationPipe } = require('@nestjs/common');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer();

    // Capture the service's own logger so the log-hygiene test can inspect it.
    logLines = [];
    const svc = app.get(ProviderPortfolioService);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (svc as any).log = {
      log: (o: unknown) => logLines.push(o),
      warn: (o: unknown) => logLines.push(o),
    };

    const { portfolioOwnerRef } = require('../../src/modules/provider/portfolio/portfolio-policy');
    ownerRef = portfolioOwnerRef(OWNER, 'portfolio-test-secret');
    otherRef = portfolioOwnerRef(OTHER, 'portfolio-test-secret');
    expect(ownerRef).not.toBe(otherRef);

    await cleanupFixtures();
    for (const [id, email] of [
      [OWNER, `${OWNER}@pf.test`],
      [OTHER, `${OTHER}@pf.test`],
    ]) {
      await prisma.user.create({
        data: {
          id,
          email,
          firstName: 'P',
          lastName: 'F',
          emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
          // Rank 0 denies everything for an ineligible account, which would
          // make every assertion below pass for the wrong reason.
          status: 'ACTIVE',
        },
      });
    }
    await prisma.serviceCategory.create({
      data: { id: CATEGORY, slug: CATEGORY, labelEn: 'Plumbing', labelAr: 'سباكة', icon: 'bolt' },
    });
    for (const [id, userId, initials] of [
      [PP, OWNER, 'PF'],
      [PP2, OTHER, 'PG'],
    ]) {
      await prisma.providerProfile.create({
        data: {
          id,
          userId,
          displayName: `Portfolio Provider ${initials}`,
          headline: 'Experienced provider serving the test region',
          bio: 'A sufficiently long biography for the onboarding policy to consider this complete.',
          phoneNumber: `+9639000005${initials === 'PF' ? '5' : '6'}`,
          // A service area no other suite uses: an eligible provider is a
          // shared-world fixture and geo-fanout counts recipients table-wide.
          serviceAreaCity: 'PortfolioTestCity',
          serviceAreaCountry: userId === OWNER ? 'SE' : 'SY',
          serviceAreaRadiusKm: 25,
          initials,
          status: 'ACTIVE',
          onboardingState: 'ACCEPTED',
          standingState: 'GOOD',
          verificationState: 'UNVERIFIED',
        },
      });
    }
  });

  beforeEach(async () => {
    await cleanupItems();
    await setLimits(12, 5 * 1024 * 1024);
    currentUser = { id: OWNER };
    logLines.length = 0;
    unavailableStorageKeys.clear();
    corruptStorageKeys.clear();
  });

  afterAll(async () => {
    await cleanupFixtures();
    await app?.close();
    await prisma.$disconnect();
    await locks?.release();
  });

  // ── lifecycle ───────────────────────────────────────────────────────────

  describe('the whole lifecycle', () => {
    it('starts empty, and says how much room there is', async () => {
      const res = await list();
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.remainingSlots).toBe(12);
      expect(res.body.maxItems).toBe(12);
    });

    it('creates, lists, updates, reorders and deletes', async () => {
      const a = await create(goodBody({ title: 'Kitchen' }));
      const b = await create(goodBody({ title: 'Bathroom' }));
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);

      let page = (await list()).body;
      expect(page.items.map((i: { title: string }) => i.title)).toEqual(['Kitchen', 'Bathroom']);
      expect(page.items.map((i: { position: number }) => i.position)).toEqual([0, 1]);
      expect(page.remainingSlots).toBe(10);

      const renamed = await patch(a.body.id, { title: 'Kitchen refit', description: 'Two days' });
      expect(renamed.status).toBe(200);
      expect(renamed.body.title).toBe('Kitchen refit');
      expect(renamed.body.description).toBe('Two days');

      const reordered = await reorder([b.body.id, a.body.id]);
      expect(reordered.status).toBe(200);
      expect(reordered.body.items.map((i: { id: string }) => i.id)).toEqual([b.body.id, a.body.id]);

      expect((await remove(a.body.id)).status).toBe(204);
      page = (await list()).body;
      expect(page.items).toHaveLength(1);
      expect(page.items[0].id).toBe(b.body.id);
      // Positions stay dense so a client can render by index.
      expect(page.items[0].position).toBe(0);
      expect(page.remainingSlots).toBe(11);
    });

    it('new work goes to the END of the gallery', async () => {
      // Prepending would silently reorder a gallery the provider arranged.
      const a = await create(goodBody({ title: 'first' }));
      const b = await create(goodBody({ title: 'second' }));
      const items = (await list()).body.items;
      expect(items[0].id).toBe(a.body.id);
      expect(items[1].id).toBe(b.body.id);
    });

    it('links a service category when given one, and tolerates none', async () => {
      const withCat = await create(goodBody({ serviceCategoryId: CATEGORY }));
      expect(withCat.body.serviceCategoryId).toBe(CATEGORY);
      const without = await create(goodBody());
      expect(without.body.serviceCategoryId).toBeNull();
    });

    it('starts every item in PENDING moderation and hides the reason until rejected', async () => {
      const created = await create(goodBody());
      expect(created.body.moderationState).toBe('PENDING');
      expect(created.body.moderationReason).toBeNull();

      await prisma.providerPortfolioItem.update({
        where: { id: created.body.id },
        data: { moderationState: 'REJECTED', moderationReason: 'FACE_VISIBLE' },
      });
      const rejected = (await list()).body.items[0];
      expect(rejected.moderationState).toBe('REJECTED');
      // Surfaced only on a rejection, because that is the only state the
      // provider can act on.
      expect(rejected.moderationReason).toBe('FACE_VISIBLE');

      await prisma.providerPortfolioItem.update({
        where: { id: created.body.id },
        data: { moderationState: 'APPROVED', moderationReason: 'FACE_VISIBLE' },
      });
      expect((await list()).body.items[0].moderationReason).toBeNull();
    });
  });

  // ── ownership / IDOR ────────────────────────────────────────────────────

  describe('one provider cannot touch another’s gallery', () => {
    let victimItemId: string;

    beforeEach(async () => {
      const mine = await create(goodBody({ title: 'victim' }));
      victimItemId = mine.body.id;
      currentUser = { id: OTHER };
    });

    it('does not list it', async () => {
      expect((await list()).body.items).toEqual([]);
    });

    it.each([
      ['update', () => patch(victimItemId, { title: 'stolen' })],
      ['delete', () => remove(victimItemId)],
    ])('refuses to %s it with a 404', async (_label, call) => {
      expect((await call()).status).toBe(404);
    });

    it('answers an item that does not exist EXACTLY as one that is not theirs', async () => {
      // Non-enumerating: the two answers must be indistinguishable, or the
      // surface becomes an oracle for which item ids exist.
      const notMine = await patch(victimItemId, { title: 'x' });
      const nonexistent = await patch(`${P}no-such-item`, { title: 'x' });

      expect(notMine.status).toBe(nonexistent.status);
      expect(notMine.body).toEqual(nonexistent.body);
    });

    it('a reorder naming another provider’s item silently ignores it', async () => {
      // Converge rather than error, and above all do not move it.
      // Keyed to OTHER's own ref: a provider can only ever publish a file
      // uploaded under their own opaque owner segment.
      const own = await create(goodBody({ title: 'theirs', storageKey: keyFor(otherRef) }));
      expect(own.status).toBe(200);
      const res = await reorder([victimItemId, own.body.id]);

      expect(res.status).toBe(200);
      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([own.body.id]);

      currentUser = { id: OWNER };
      const victim = (await list()).body.items[0];
      expect(victim.id).toBe(victimItemId);
      expect(victim.position).toBe(0);
    });

    it('cannot publish a key the server never issued, even a well-formed one', async () => {
      // Sprint 09B.29 Phase 4. The key below is shaped correctly and sits
      // under the CALLER's own opaque ref, so every check that existed
      // before this sprint passes it. What refuses it is that no presign ever
      // reserved it — which is what stops a client attaching an object it
      // guessed rather than one the server handed it.
      const res = await request(http)
        .post(base)
        .send({
          storageKey: `portfolio-staging/${otherRef}/${P}never-reserved.jpg`,
          contentType: 'image/jpeg',
          sizeBytes: 1024,
          publicationRightAck: true,
        });

      expect(res.status).toBe(400);
      expect(res.body?.error?.details?.reason).toBe('UPLOAD_NOT_RESERVED');
    });

    it('cannot claim a reservation belonging to another provider', async () => {
      // The key passes every SHAPE check for this caller — it sits under
      // their own opaque ref — but the ledger says the reservation belongs to
      // the other provider. The claim matches on the owner COLUMN, so the
      // attach is refused on ownership rather than on the key's spelling.
      // This is the case a prefix check alone could never catch.
      const stolen = `portfolio-staging/${otherRef}/${P}not-mine.jpg`;
      await prisma.mediaAsset.upsert({
        where: { storageKey: stolen },
        create: {
          visibility: 'PUBLIC',
          storageKey: stolen,
          declaredMimeType: 'image/jpeg',
          sizeBytes: 1024,
          ownerUserId: OWNER,
          uploadCompletedAt: null,
          uploadExpiresAt: new Date(Date.now() + 3_600_000),
        },
        update: {},
      });

      const res = await request(http).post(base).send({
        storageKey: stolen,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
        publicationRightAck: true,
      });

      expect(res.status).toBe(400);
      // And the victim's reservation is untouched, so a failed theft cannot
      // even consume the upload it was aimed at.
      const row = await prisma.mediaAsset.findUnique({ where: { storageKey: stolen } });
      expect(row.ownerUserId).toBe(OWNER);
      expect(row.uploadCompletedAt).toBeNull();
    });

    it('cannot publish a file uploaded by another provider', async () => {
      // Ownership is inside the storage key, so guessing one is not enough.
      const res = await create(
        goodBody({ storageKey: `portfolio-staging/${ownerRef}/${P}stolen.jpg` }),
      );
      expect(res.status).toBe(400);
      expect(res.body?.error?.details?.reason).toBe('NOT_A_PORTFOLIO_KEY');
    });
  });

  // ── evidence separation ─────────────────────────────────────────────────

  describe('verification evidence can never become portfolio media', () => {
    it('refuses an evidence storage key', async () => {
      const res = await create(goodBody({ storageKey: `verification/${P}case/${P}doc.jpg` }));
      expect(res.status).toBe(400);
      expect(res.body?.error?.details?.reason).toBe('NOT_A_PORTFOLIO_KEY');
    });

    it('refuses a traversal that climbs out of the portfolio namespace', async () => {
      const res = await create(
        goodBody({ storageKey: `portfolio-staging/${ownerRef}/../../verification/case/doc.jpg` }),
      );
      expect(res.status).toBe(400);
    });

    it('creates its MediaAsset as PUBLIC, under the portfolio prefix', async () => {
      const created = await create(goodBody());
      const item = await prisma.providerPortfolioItem.findUnique({
        where: { id: created.body.id },
        select: { mediaAsset: { select: { visibility: true, storageKey: true } } },
      });
      expect(item.mediaAsset.visibility).toBe('PUBLIC');
      expect(item.mediaAsset.storageKey.startsWith(`portfolio-staging/${ownerRef}/`)).toBe(true);
    });

    it('deleting a portfolio item never marks a RESTRICTED asset for cleanup', async () => {
      // The scoped WHERE on the media update, observed. A mis-linked row must
      // not be able to reach into the evidence namespace on the way out.
      const evidence = await prisma.mediaAsset.create({
        data: {
          id: `${P}eviasset`,
          visibility: 'RESTRICTED',
          storageKey: `verification/${P}case/${P}evidence.pdf`,
          declaredMimeType: 'application/pdf',
          sizeBytes: 10,
          ownerUserId: OWNER,
        },
      });
      const item = await prisma.providerPortfolioItem.create({
        data: { providerProfileId: PP, mediaAssetId: evidence.id, position: 0 },
      });

      expect((await remove(item.id)).status).toBe(204);

      const after = await prisma.mediaAsset.findUnique({ where: { id: evidence.id } });
      expect(after.deletedAt).toBeNull();
      expect(after.deletionReason).toBeNull();
      expect(after.visibility).toBe('RESTRICTED');
    });

    it('a portfolio delete RETIRES only the PUBLIC asset it owns', async () => {
      // Non-vacuity for the test above: the scoped update must still work for
      // the case it is meant for.
      const created = await create(goodBody());
      const before = await prisma.providerPortfolioItem.findUnique({
        where: { id: created.body.id },
        select: { mediaAssetId: true },
      });
      await remove(created.body.id);

      const asset = await prisma.mediaAsset.findUnique({ where: { id: before.mediaAssetId } });
      expect(asset).not.toBeNull();
      expect(asset.retainUntil).not.toBeNull();
      expect(asset.deletionReason).toBe('PROVIDER_REMOVED_PORTFOLIO_ITEM');

      // Sprint 09B.29 Phase 4 — THIS ASSERTION WAS INVERTED, and that was the
      // O-5 defect.
      //
      // The delete used to write `deletedAt` here, and this test used to
      // require it. But the schema defines that column as "confirmed gone from
      // storage", and nothing deleted the object — so the row asserted the
      // image was gone while it was still being served at its public URL, and
      // the test certified the lie.
      //
      // The delete now records INTENT (`retainUntil` + a reason), and
      // `PublicMediaCleanupService` writes `deletedAt` after storage confirms
      // the bytes are actually absent. See
      // phase4-public-media-lifecycle.integration.spec.ts for the other half.
      expect(asset.deletedAt).toBeNull();
    });
  });

  // ── what the wire carries ───────────────────────────────────────────────

  describe('internal metadata never reaches the client', () => {
    it('exposes no storage key, media asset id, or profile id', async () => {
      await create(goodBody({ title: 'x' }));
      const raw = JSON.stringify((await list()).body);

      for (const forbidden of ['storageKey', 'mediaAssetId', 'providerProfileId', PP, OWNER]) {
        expect(raw).not.toContain(forbidden);
      }
      // The URL necessarily references the object, but its owner segment is an
      // HMAC: a public portfolio image URL is handed to every customer, and a
      // raw user id in it would publish an internal identifier that correlates
      // the provider across every other surface.
      expect(raw).toContain('/v1/me/provider/portfolio/');
      expect(raw).toContain('/media');
      expect(raw).not.toContain(OWNER);
    });

    it('emits exactly the allowlisted item keys', async () => {
      const created = await create(goodBody());
      expect(Object.keys(created.body).sort()).toEqual(
        [
          'createdAt',
          'description',
          'id',
          'media',
          'moderationReason',
          'moderationState',
          'position',
          'serviceCategoryId',
          'title',
        ].sort(),
      );
      expect(Object.keys(created.body.media).sort()).toEqual(['contentType', 'url'].sort());
    });

    it('logs no storage key, user id or title', async () => {
      await create(goodBody({ title: 'A customer kitchen in Aleppo' }));
      const serialised = JSON.stringify(logLines);

      expect(logLines.length).toBeGreaterThan(0);
      for (const pii of [OWNER, 'portfolio/', 'A customer kitchen']) {
        expect(serialised).not.toContain(pii);
      }
    });
  });

  // ── limits ──────────────────────────────────────────────────────────────

  describe('configured limits', () => {
    it('uses the annual plan for Syria and the legacy default elsewhere without an override', async () => {
      await prisma.platformSetting.delete({ where: { key: 'provider_portfolio_max_items' } });
      expect((await list()).body.maxItems).toBe(12);
      currentUser = { id: OTHER };
      expect((await list()).body.maxItems).toBe(5);
      for (let i = 0; i < 5; i++) {
        expect((await create(goodBody({ storageKey: keyFor(otherRef) }))).status).toBe(200);
      }
      const sixth = await create(goodBody({ storageKey: keyFor(otherRef) }));
      expect(sixth.status).toBe(400);
      expect(sixth.body.error.details.reason).toBe('LIMIT_REACHED');
    });

    it('enforces the lower of the global override and the Syrian provider plan', async () => {
      currentUser = { id: OTHER };
      expect((await list()).body.maxItems).toBe(5);
      await setLimits(1, 5 * 1024 * 1024);
      expect((await list()).body.maxItems).toBe(1);
      expect((await create(goodBody({ storageKey: keyFor(otherRef) }))).status).toBe(200);
      expect((await create(goodBody({ storageKey: keyFor(otherRef) }))).status).toBe(400);
    });

    it('refuses the item past the ceiling, and says which rule fired', async () => {
      await setLimits(2, 5 * 1024 * 1024);
      await create(goodBody());
      await create(goodBody());
      const third = await create(goodBody());

      expect(third.status).toBe(400);
      expect(third.body?.error?.details?.reason).toBe('LIMIT_REACHED');
      expect((await list()).body.remainingSlots).toBe(0);
    });

    it('a LOWERED ceiling keeps existing work published', async () => {
      await setLimits(3, 5 * 1024 * 1024);
      await create(goodBody());
      await create(goodBody());
      await create(goodBody());

      await setLimits(1, 5 * 1024 * 1024);
      const page = (await list()).body;

      // Three items still visible. An operator tightening a limit must not
      // silently unpublish work customers were already shown.
      expect(page.items).toHaveLength(3);
      expect(page.remainingSlots).toBe(0);
      expect((await create(goodBody())).status).toBe(400);
    });

    it('refuses a file over the configured size', async () => {
      // 64 KiB is the schema FLOOR for this setting. A smaller value would be
      // clamped back to the default — correctly, since a row below the floor
      // was written by something that bypassed the admin validation — and the
      // test would then be asserting the fallback rather than the limit.
      await setLimits(12, 64 * 1024);
      const res = await create(goodBody({ sizeBytes: 128 * 1024 }));
      expect(res.status).toBe(400);
      expect(res.body?.error?.details?.reason).toBe('FILE_TOO_LARGE');
    });

    it.each([
      ['video/mp4', 'video'],
      ['application/pdf', 'a document'],
      ['image/svg+xml', 'SVG, which can carry script'],
    ])('refuses %s (%s)', async (contentType) => {
      const res = await create(goodBody({ contentType }));
      // Refused by the DTO whitelist before the service is reached.
      expect(res.status).toBe(400);
    });

    it('refuses a create without the publication-right acknowledgement', async () => {
      for (const ack of [false, 'true', undefined]) {
        const body = goodBody();
        if (ack === undefined) delete (body as Record<string, unknown>).publicationRightAck;
        else (body as Record<string, unknown>).publicationRightAck = ack;
        expect((await create(body)).status).toBe(400);
      }
    });

    it('records WHEN the publication right was acknowledged', async () => {
      const created = await create(goodBody());
      const row = await prisma.providerPortfolioItem.findUnique({
        where: { id: created.body.id },
        select: { publicationRightAckAt: true, publicationRightAckText: true },
      });
      expect(row.publicationRightAckAt).not.toBeNull();
      expect(row.publicationRightAckText).toBe('PROVIDER_CONFIRMED_RIGHT_TO_PUBLISH');
    });

    it('rejects an unknown field rather than ignoring it', async () => {
      const res = await create(goodBody({ moderationState: 'APPROVED' }));
      expect(res.status).toBe(400);
    });
  });

  // ── idempotency and concurrency ─────────────────────────────────────────

  describe('idempotency and concurrency', () => {
    it('posting the same storage key twice yields ONE item', async () => {
      const body = goodBody({ title: 'once' });
      const first = await create(body);
      const second = await create(body);

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.body.id).toBe(first.body.id);
      expect((await list()).body.items).toHaveLength(1);
    });

    it('the idempotent replay is not refused by the limit it already occupies', async () => {
      // The ordering trap: check the replay BEFORE the ceiling, or a retry of
      // the create that filled the last slot is rejected for filling it.
      await setLimits(1, 5 * 1024 * 1024);
      const body = goodBody();
      const first = await create(body);
      const replay = await create(body);

      expect(replay.status).toBe(200);
      expect(replay.body.id).toBe(first.body.id);
    });

    it('replays an attachment committed between the first lookup and reservation check', async () => {
      const body = goodBody();
      const created = await create(body);
      // Reproduce the stale first read from a competing request, with the
      // successful attachment and claimed reservation still in real Postgres.
      const firstLookup = jest
        .spyOn(prisma.providerPortfolioItem, 'findFirst')
        .mockResolvedValueOnce(null);
      try {
        const replay = await request(http).post(base).send(body);
        expect(replay.status).toBe(200);
        expect(replay.body.id).toBe(created.body.id);
        expect((await list()).body.items).toHaveLength(1);
      } finally {
        firstLookup.mockRestore();
      }
    });

    it('two concurrent creates of one key produce exactly one item', async () => {
      await setLimits(1, 5 * 1024 * 1024);
      const body = goodBody();
      // ONE reservation, then two concurrent attaches — which is the real
      // shape of this race. A double-tap sends the second attach for a key the
      // first presign already reserved; it does not presign twice.
      //
      // Sprint 09B.29 Phase 4: reserving inside both `create` calls raced the
      // unique `storageKey` and threw out of the FIXTURE rather than the code
      // under test. CI caught it; the local run had not.
      await reserveKey(body.storageKey);
      const [a, b] = await Promise.all([
        request(http).post(base).send(body),
        request(http).post(base).send(body),
      ]);

      // A retry replays the item even when the first attachment filled the
      // last slot. Both requests succeed without claiming another asset.
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.id).toBe(b.body.id);
      expect((await list()).body.items).toHaveLength(1);
      expect(
        await prisma.mediaAsset.count({
          where: { ownerUserId: OWNER, uploadCompletedAt: { not: null } },
        }),
      ).toBe(1);
    });

    it('does not oversubscribe the last gallery slot under concurrent distinct uploads', async () => {
      await setLimits(1, 5 * 1024 * 1024);
      const bodies = [goodBody(), goodBody()];
      await Promise.all(bodies.map((body) => reserveKey(body.storageKey)));
      const results = await Promise.all(bodies.map((body) => request(http).post(base).send(body)));
      expect(results.filter((result) => result.status === 200)).toHaveLength(1);
      expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
      expect(results.find((result) => result.status === 400)?.body.error.details.reason).toBe(
        'LIMIT_REACHED',
      );
      expect((await list()).body.items).toHaveLength(1);
      expect(
        await prisma.mediaAsset.count({
          where: { ownerUserId: OWNER, uploadCompletedAt: { not: null } },
        }),
      ).toBe(1);
    });

    it('refuses attachment of a header-valid upload with corrupt pixel data', async () => {
      const body = goodBody();
      await reserveKey(body.storageKey);
      corruptStorageKeys.add(body.storageKey);
      const result = await request(http).post(base).send(body);
      expect(result.status).toBe(400);
      expect(result.body.error.details.reason).toBe('INVALID_IMAGE');
      expect((await list()).body.items).toEqual([]);
      expect(
        (await prisma.mediaAsset.findUnique({ where: { storageKey: body.storageKey } }))
          .uploadCompletedAt,
      ).toBeNull();
    });

    it.each(['expired', 'retired', 'erasing'] as const)(
      'refuses an %s upload reservation without attaching it',
      async (state) => {
        const body = goodBody();
        await reserveKey(body.storageKey);
        await prisma.mediaAsset.update({
          where: { storageKey: body.storageKey },
          data:
            state === 'expired'
              ? { uploadExpiresAt: new Date(Date.now() - 1) }
              : state === 'retired'
                ? { retainUntil: new Date() }
                : { erasureStartedAt: new Date() },
        });
        const result = await request(http).post(base).send(body);
        expect(result.status).toBe(400);
        expect(result.body.error.details.reason).toBe('UPLOAD_NOT_RESERVED');
        expect((await list()).body.items).toEqual([]);
        expect(
          (await prisma.mediaAsset.findUnique({ where: { storageKey: body.storageKey } }))
            .uploadCompletedAt,
        ).toBeNull();
      },
    );

    it('deleting twice is a no-op, not an error', async () => {
      // A double-tap on a phone must not produce an error nobody can act on.
      const created = await create(goodBody());
      expect((await remove(created.body.id)).status).toBe(204);
      expect((await remove(created.body.id)).status).toBe(204);
      expect((await list()).body.items).toEqual([]);
    });

    it('two concurrent deletes both settle without corrupting the gallery', async () => {
      const a = await create(goodBody());
      const b = await create(goodBody());
      const [r1, r2] = await Promise.all([remove(a.body.id), remove(a.body.id)]);

      expect([r1.status, r2.status]).toEqual([204, 204]);
      const page = (await list()).body;
      expect(page.items.map((i: { id: string }) => i.id)).toEqual([b.body.id]);
      expect(page.items[0].position).toBe(0);
    });

    it('two concurrent reorders leave positions dense and unique', async () => {
      const ids = [];
      for (let i = 0; i < 4; i++) ids.push((await create(goodBody())).body.id);

      const results = await Promise.all([reorder([...ids].reverse()), reorder(ids)]);
      expect(results.map((result) => result.status)).toEqual([200, 200]);

      const items = (await list()).body.items;
      const positions = items.map((i: { position: number }) => i.position).sort();
      expect(positions).toEqual([0, 1, 2, 3]);
      expect(new Set(items.map((i: { id: string }) => i.id)).size).toBe(4);
    });

    it('reordering while different photos are deleted succeeds with a dense surviving gallery', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 4; i++) ids.push((await create(goodBody())).body.id);

      const results = await Promise.all([
        reorder([...ids].reverse()),
        remove(ids[1]),
        remove(ids[3]),
      ]);
      expect(results.map((result) => result.status)).toEqual([200, 204, 204]);
      const items = (await list()).body.items;
      expect(items.map((item: { id: string }) => item.id).sort()).toEqual([ids[0], ids[2]].sort());
      expect(items.map((item: { position: number }) => item.position)).toEqual([0, 1]);
    });

    it('appending a photo while another is deleted preserves both changes without position gaps', async () => {
      const first = await create(goodBody());
      const second = await create(goodBody());
      const body = goodBody();
      await reserveKey(body.storageKey);

      const [removed, added] = await Promise.all([
        remove(first.body.id),
        request(http).post(base).send(body),
      ]);
      expect([removed.status, added.status]).toEqual([204, 200]);
      const items = (await list()).body.items;
      expect(items.map((item: { id: string }) => item.id)).toEqual([second.body.id, added.body.id]);
      expect(items.map((item: { position: number }) => item.position)).toEqual([0, 1]);
      expect(
        items.every((item: { moderationState: string }) => item.moderationState === 'PENDING'),
      ).toBe(true);
    });

    it('repeating one update is stable', async () => {
      const created = await create(goodBody());
      const a = await patch(created.body.id, { title: 'same' });
      const b = await patch(created.body.id, { title: 'same' });
      expect(a.body).toEqual(b.body);
    });
  });

  // ── update rules ────────────────────────────────────────────────────────

  describe('what an update may change', () => {
    it('changes caption, description and category', async () => {
      const created = await create(goodBody());
      const res = await patch(created.body.id, {
        title: 'New title',
        description: 'New description',
        serviceCategoryId: CATEGORY,
      });
      expect(res.body).toMatchObject({
        title: 'New title',
        description: 'New description',
        serviceCategoryId: CATEGORY,
      });
    });

    it('clears a caption when explicitly set to null', async () => {
      const created = await create(goodBody({ title: 'remove me' }));
      const res = await patch(created.body.id, { title: null });
      expect(res.body.title).toBeNull();
    });

    it('leaves untouched fields alone', async () => {
      const created = await create(goodBody({ title: 'keep', description: 'keep too' }));
      const res = await patch(created.body.id, { title: 'changed' });
      expect(res.body.description).toBe('keep too');
    });

    it('cannot swap the media behind an item', async () => {
      // Media is immutable: replacing the image behind an approved item would
      // launder unmoderated content through a decision made about something
      // else. The DTO has no field for it, and an attempt is refused outright.
      const created = await create(goodBody());
      const res = await patch(created.body.id, {
        storageKey: `portfolio-staging/${ownerRef}/${P}other.jpg`,
      });
      expect(res.status).toBe(400);
    });

    it('cannot set its own moderation state', async () => {
      const created = await create(goodBody());
      const res = await patch(created.body.id, { moderationState: 'APPROVED' });
      expect(res.status).toBe(400);

      const row = await prisma.providerPortfolioItem.findUnique({
        where: { id: created.body.id },
        select: { moderationState: true },
      });
      expect(row.moderationState).toBe('PENDING');
    });

    it('cannot update a deleted item', async () => {
      const created = await create(goodBody());
      await remove(created.body.id);
      expect((await patch(created.body.id, { title: 'zombie' })).status).toBe(404);
    });
  });
  describe('Admin moderation over real transactions', () => {
    const adminBase = `/v1/admin/providers/${PP}/portfolio`;
    it('approves the observed image revision and rejects reuse of an older revision', async () => {
      const created = await create(goodBody({ title: 'Review this work' }));
      expect(created.status).toBe(200);
      currentUser = { id: OTHER };
      const detail = await request(http).get(adminBase);
      expect(detail.status).toBe(200);
      const revision = detail.body.items[0].revision;
      const result = await request(http)
        .patch(`${adminBase}/${created.body.id}/review`)
        .send({ action: 'APPROVE', expectedRevision: revision });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ moderationState: 'APPROVED', revision: revision + 1 });
      expect(result.body.history[0]).toMatchObject({ action: 'APPROVED', revision: revision + 1 });
      const stale = await request(http)
        .patch(`${adminBase}/${created.body.id}/review`)
        .send({ action: 'REJECT', expectedRevision: revision, reason: 'Changed my mind' });
      expect(stale.status).toBe(409);
      expect(
        await prisma.auditEvent.count({
          where: {
            userId: OTHER,
            type: 'ADMIN_PORTFOLIO_REJECTED',
            metadata: { path: ['itemId'], equals: created.body.id },
          },
        }),
      ).toBe(0);
    });

    it('does not allow an administrator to review their own image', async () => {
      const created = await create(goodBody());
      const result = await request(http)
        .patch(`${adminBase}/${created.body.id}/review`)
        .send({ action: 'APPROVE', expectedRevision: 1 });
      expect(result.status).toBe(403);
      expect((await request(http).get(adminBase)).body.items[0].availableActions).toEqual([]);
    });

    it('keeps pending media private while owner and authorized reviewer can inspect it', async () => {
      const body = goodBody();
      const created = await create(body);
      expect(created.status).toBe(200);
      expect((await request(http).get(`${base}/${created.body.id}/media`)).status).toBe(200);
      currentUser = { id: OTHER };
      expect((await request(http).get(`${base}/${created.body.id}/media`)).status).toBe(404);
      expect((await request(http).get(`${adminBase}/${created.body.id}/media`)).status).toBe(200);
      expect(
        (await request(http).get(`/v1/admin/providers/${PP2}/portfolio/${created.body.id}/media`))
          .status,
      ).toBe(404);
    });

    it('does not publish absent bytes and still accepts an explained replacement request', async () => {
      const body = goodBody();
      const created = await create(body);
      expect(created.status).toBe(200);
      unavailableStorageKeys.add(body.storageKey);
      currentUser = { id: OTHER };
      expect((await request(http).get(`${adminBase}/${created.body.id}/media`)).status).toBe(404);
      const result = await request(http)
        .patch(`${adminBase}/${created.body.id}/review`)
        .send({ action: 'APPROVE', expectedRevision: 1 });
      expect(result.status).toBe(409);
      expect(result.body.error.details.reason).toBe('MEDIA_UNAVAILABLE');
      const before = await prisma.providerPortfolioItem.findUnique({
        where: { id: created.body.id },
      });
      expect(before).toMatchObject({ revision: 1, moderationState: 'PENDING' });
      const rejected = await request(http).patch(`${adminBase}/${created.body.id}/review`).send({
        action: 'REJECT',
        expectedRevision: 1,
        reason: 'Please replace the unavailable image.',
      });
      expect(rejected.status).toBe(200);
      expect(rejected.body).toMatchObject({ revision: 2, moderationState: 'REJECTED' });
    });

    it('keeps rejected originals available privately to their owner for correction', async () => {
      const created = await create(goodBody());
      currentUser = { id: OTHER };
      const rejected = await request(http).patch(`${adminBase}/${created.body.id}/review`).send({
        action: 'REJECT',
        expectedRevision: 1,
        reason: 'Please remove the visible customer address.',
      });
      expect(rejected.status).toBe(200);
      currentUser = { id: OWNER };
      const preview = await request(http).get(`${base}/${created.body.id}/media`);
      expect(preview.status).toBe(200);
      expect(preview.headers['cache-control']).toBe('private, no-store');
      expect((await list()).body.items[0].moderationReason).toBe(
        'Please remove the visible customer address.',
      );
    });

    it.each(['retired', 'erasing', 'quarantined', 'unfinalized'] as const)(
      'denies current bytes and approval for %s media',
      async (state) => {
        const created = await create(goodBody());
        expect(created.status).toBe(200);
        const item = await prisma.providerPortfolioItem.findUnique({
          where: { id: created.body.id },
        });
        await prisma.mediaAsset.update({
          where: { id: item.mediaAssetId },
          data:
            state === 'retired'
              ? { retainUntil: new Date() }
              : state === 'erasing'
                ? { erasureStartedAt: new Date() }
                : state === 'quarantined'
                  ? { scanState: 'QUARANTINED' }
                  : { uploadCompletedAt: null },
        });
        currentUser = { id: OTHER };
        const detail = (await request(http).get(adminBase)).body.items[0];
        expect(detail).toMatchObject({
          reviewBlockedReason: 'MEDIA_UNAVAILABLE',
          availableActions: ['REJECT'],
        });
        expect((await request(http).get(`${adminBase}/${created.body.id}/media`)).status).toBe(404);
        expect(
          (
            await request(http)
              .patch(`${adminBase}/${created.body.id}/review`)
              .send({ action: 'APPROVE', expectedRevision: 1 })
          ).status,
        ).toBe(409);
      },
    );

    it('reordering retains approval while a material edit resets review and preserves its history', async () => {
      const created = await create(goodBody({ title: 'Original' }));
      currentUser = { id: OTHER };
      expect(
        (
          await request(http)
            .patch(`${adminBase}/${created.body.id}/review`)
            .send({ action: 'APPROVE', expectedRevision: 1 })
        ).status,
      ).toBe(200);
      currentUser = { id: OWNER };
      expect(
        (
          await request(http)
            .post(`${base}/reorder`)
            .send({ itemIds: [created.body.id] })
        ).status,
      ).toBe(200);
      expect((await list()).body.items[0].moderationState).toBe('APPROVED');
      expect(
        (await patch(created.body.id, { title: 'Material new caption' })).body.moderationState,
      ).toBe('PENDING');
      currentUser = { id: OTHER };
      const detail = (await request(http).get(adminBase)).body.items[0];
      expect(detail.revision).toBe(3);
      expect(detail.history.map((event: { action: string }) => event.action)).toEqual([
        'CONTENT_UPDATED',
        'APPROVED',
      ]);
    });

    it('allows only one winner when two reviewers decide the same revision', async () => {
      const created = await create(goodBody());
      currentUser = { id: OTHER };
      const results = await Promise.all([
        request(http)
          .patch(`${adminBase}/${created.body.id}/review`)
          .send({ action: 'APPROVE', expectedRevision: 1 }),
        request(http)
          .patch(`${adminBase}/${created.body.id}/review`)
          .send({ action: 'REJECT', expectedRevision: 1, reason: 'Customer address visible' }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
      expect(
        await prisma.auditEvent.count({
          where: {
            userId: OTHER,
            type: { in: ['ADMIN_PORTFOLIO_APPROVED', 'ADMIN_PORTFOLIO_REJECTED'] },
            metadata: { path: ['itemId'], equals: created.body.id },
          },
        }),
      ).toBe(1);
    });
  });
});
