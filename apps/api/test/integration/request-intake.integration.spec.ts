/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any --
 * Real PostgreSQL with lazy Prisma loading, matching the existing integration
 * gate. Only authentication identity, the external model and rate storage are
 * substituted; HTTP validation, CSRF, policy, repositories and transactions run.
 */
export {};

import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { APP_FILTER } from '@nestjs/core';
import {
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { IntakeAnswers, IntakeSessionView } from '@homeservicemarketplace/contracts';
import { acquireAdvisoryLocks, fixturePrefix, type HeldLock } from '../support/db-isolation';

const database = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const P = fixturePrefix('request-intake');
const OWNER = `${P}owner`;
const OTHER = `${P}other`;
const ROOT = '/v1/me/request-intakes';
const guided = {
  mode: 'guided',
  suggestions: [],
  questionId: null,
  questionText: null,
  message: { ar: 'أسئلة موجهة', en: 'Guided questions' },
  reason: 'not_configured',
};

class FixtureIdentity implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const id = req.header('x-fixture-user');
    if (![OWNER, OTHER].includes(id)) return false;
    req.user = { id, sessionId: 'fixture', jti: 'fixture', roles: ['CUSTOMER'] };
    req.authTransport = 'cookie';
    return true;
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

database('Adaptive request intake — real HTTP and PostgreSQL', () => {
  jest.setTimeout(120_000);
  let prisma: any;
  let app: INestApplication;
  let http: any;
  let locks: HeldLock | undefined;
  let categoryId: string;
  let otherCategoryId: string;
  let requestRepo: any;
  let outbox: any;
  const ai = { availability: () => ({ available: true, result: guided }), suggest: jest.fn() };
  const rateLimits = { consume: jest.fn() };

  const call = (
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object | string,
    user = OWNER,
    csrf = true,
  ) => {
    const pending = request(http)
      [method](path)
      .set('x-fixture-user', user)
      .set('Cookie', 'hsm_csrf=intake-fixture');
    if (csrf) pending.set('x-csrf-token', 'intake-fixture');
    return body === undefined ? pending : pending.send(body);
  };
  const reason = (response: any) => response.body.error?.details?.reason;
  const create = async (
    over: Record<string, unknown> = {},
    user = OWNER,
  ): Promise<IntakeSessionView> => {
    const response = await call(
      'post',
      ROOT,
      {
        categoryId,
        workType: 'repair',
        description: 'Water is dripping beneath the kitchen sink.',
        answers: {},
        ...over,
      },
      user,
    );
    expect(response.status).toBe(201);
    return response.body;
  };
  const patch = async (
    draft: IntakeSessionView,
    over: Record<string, unknown>,
  ): Promise<IntakeSessionView> => {
    const response = await call('patch', `${ROOT}/${draft.id}`, {
      expectedRevision: draft.revision,
      ...over,
    });
    expect(response.status).toBe(200);
    return response.body;
  };
  const ready = async (over: Record<string, unknown> = {}): Promise<IntakeSessionView> => {
    let draft = await create(over);
    for (let pass = 0; pass < 8 && !draft.evaluation.canPublish; pass++) {
      const answers: IntakeAnswers = {};
      for (const id of draft.evaluation.missingRequiredIds) {
        const q = draft.questions.find((item) => item.id === id)!;
        answers[id] =
          q.group === 'safety'
            ? ['none']
            : q.allowUnknown
              ? 'unknown'
              : q.kind === 'number'
                ? (q.min ?? 1)
                : (q.options?.[0]?.value ?? 'Observed condition');
      }
      draft = await patch(draft, { answers });
    }
    expect(draft.evaluation.canPublish).toBe(true);
    expect(draft.evaluation.readiness).toBe('inspection');
    return draft;
  };
  const reviewed = async (): Promise<IntakeSessionView> => {
    const draft = await ready();
    const response = await call('post', `${ROOT}/${draft.id}/review`, {
      expectedRevision: draft.revision,
    });
    expect(response.status).toBe(200);
    expect(response.body.reviewedRevision).toBe(draft.revision);
    return response.body;
  };
  const payload = (draft: IntakeSessionView, over: Record<string, unknown> = {}) => ({
    intakeId: draft.id,
    intakeRevision: draft.revision,
    intakeLocale: 'en',
    categoryId: draft.categoryId,
    scheduleType: 'ASAP',
    manualAddress: { line1: '12 Integration Street', city: 'Aleppo', country: 'SY' },
    idempotencyKey: randomUUID(),
    ...over,
  });
  async function cleanup() {
    const rows = await prisma.serviceRequest.findMany({
      where: { seekerUserId: { in: [OWNER, OTHER] } },
      select: { id: true },
    });
    const ids = rows.map((row: { id: string }) => row.id);
    await prisma.outboxHandlerRun.deleteMany({
      where: { event: { aggregateType: 'ServiceRequest', aggregateId: { in: ids } } },
    });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'ServiceRequest', aggregateId: { in: ids } },
    });
    await prisma.serviceRequest.deleteMany({ where: { seekerUserId: { in: [OWNER, OTHER] } } });
    await prisma.requestIntakeDraft.deleteMany({ where: { userId: { in: [OWNER, OTHER] } } });
    await prisma.user.deleteMany({ where: { id: { in: [OWNER, OTHER] } } });
  }

  beforeAll(async () => {
    locks = await acquireAdvisoryLocks([
      { resource: 'outbox', mode: 'shared' },
      { resource: 'serviceRequests', mode: 'shared' },
    ]);
    prisma = require('@homeservicemarketplace/database').prisma;
    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const {
      AddressRepository,
    } = require('../../src/infrastructure/persistence/addresses/address.repository');
    const {
      ServiceCategoryRepository,
    } = require('../../src/infrastructure/persistence/services/service-category.repository');
    const {
      ServiceRequestRepository,
    } = require('../../src/infrastructure/persistence/requests/service-request.repository');
    const {
      ServiceRequestEventRepository,
    } = require('../../src/infrastructure/persistence/requests/service-request-event.repository');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const { RateLimitStore } = require('../../src/infrastructure/throttle/rate-limit.store');
    const { RequestMediaService } = require('../../src/modules/media/request-media.service');
    const {
      RequestIntakeService,
    } = require('../../src/modules/request-intake/request-intake.service');
    const {
      RequestIntakeAiService,
    } = require('../../src/modules/request-intake/request-intake-ai.service');
    const {
      RequestIntakeController,
    } = require('../../src/modules/request-intake/request-intake.controller');
    const { RequestsService } = require('../../src/modules/requests/requests.service');
    const { RequestsController } = require('../../src/modules/requests/requests.controller');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const config = {
      isProduction: true,
      get: (name: string) => (name === 'AUTH_COOKIE_PREFIX' ? 'hsm' : undefined),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [RequestIntakeController, RequestsController],
      providers: [
        RequestIntakeService,
        RequestsService,
        AddressRepository,
        ServiceCategoryRepository,
        ServiceRequestRepository,
        ServiceRequestEventRepository,
        OutboxRepository,
        TransactionRunner,
        { provide: PrismaService, useValue: { client: prisma } },
        { provide: AppConfigService, useValue: config },
        { provide: RequestIntakeAiService, useValue: ai },
        { provide: RateLimitStore, useValue: rateLimits },
        {
          provide: RequestMediaService,
          useValue: { resolveClaimable: async () => [], claim: async () => undefined },
        },
        { provide: APP_FILTER, useValue: new AllExceptionsFilter(config) },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(FixtureIdentity)
      .compile();
    requestRepo = moduleRef.get(ServiceRequestRepository);
    outbox = moduleRef.get(OutboxRepository);
    app = moduleRef.createNestApplication();
    app.useLogger(false);
    app.use(cookieParser());
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.listen(0, '127.0.0.1');
    http = app.getHttpServer();
    await cleanup();
    await prisma.user.createMany({
      data: [OWNER, OTHER].map((id) => ({
        id,
        email: `${id}@example.invalid`,
        firstName: 'Intake',
        lastName: 'Fixture',
      })),
    });
    const plumbing = await prisma.serviceCategory.findUnique({ where: { slug: 'plumbing' } });
    const electrical = await prisma.serviceCategory.findUnique({ where: { slug: 'electrical' } });
    if (!plumbing?.isActive || !electrical?.isActive)
      throw new Error(
        'Reference specialty catalog must be seeded before intake integration tests.',
      );
    categoryId = plumbing.id;
    otherCategoryId = electrical.id;
  });

  beforeEach(() => {
    ai.suggest.mockReset().mockResolvedValue(guided);
    rateLimits.consume
      .mockReset()
      .mockResolvedValue({ isBlocked: false, secondsUntilBlockExpires: 0 });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    try {
      if (prisma) await cleanup();
    } finally {
      await app?.close();
      await locks?.release();
    }
  });

  it('uses authenticated owner identity, real CSRF and bounded strict DTO validation', async () => {
    expect((await request(http).get(ROOT)).status).toBe(403);
    expect(
      (
        await call(
          'post',
          ROOT,
          { categoryId, workType: 'repair', description: '', answers: {} },
          OWNER,
          false,
        )
      ).status,
    ).toBe(403);
    for (const over of [
      { userId: OTHER },
      { expectedRevision: 1 },
      { description: 'x'.repeat(2001) },
      { answers: [] },
      { answers: { quantity: -1 } },
      { answers: { inventedQuestion: 'yes' } },
      { workType: 'invented' },
      { categoryId: 'missing-category' },
    ]) {
      const response = await call('post', ROOT, {
        categoryId,
        workType: 'repair',
        description: '',
        answers: {},
        ...over,
      });
      expect(response.status).toBe(400);
    }
    const templates = await call('get', `${ROOT}/templates`);
    expect(templates.status).toBe(200);
    expect(templates.headers['cache-control']).toContain('no-store');
    expect(templates.body.templates.map((t: { specialty: string }) => t.specialty)).toContain(
      'plumbing',
    );
  });

  it('isolates every draft endpoint and publication from another account', async () => {
    const draft = await create();
    expect((await call('get', `${ROOT}/${draft.id}`, undefined, OTHER)).status).toBe(404);
    expect(
      (
        await call(
          'patch',
          `${ROOT}/${draft.id}`,
          { expectedRevision: draft.revision, description: 'Foreign edit' },
          OTHER,
        )
      ).status,
    ).toBe(404);
    for (const operation of ['review', 'discard', 'assist']) {
      expect(
        (
          await call(
            'post',
            `${ROOT}/${draft.id}/${operation}`,
            {
              expectedRevision: draft.revision,
              ...(operation === 'assist' ? { locale: 'en' } : {}),
            },
            OTHER,
          )
        ).status,
      ).toBe(404);
    }
    expect((await call('post', '/v1/me/requests', payload(draft), OTHER)).status).toBe(404);
    const list = await call('get', ROOT, undefined, OTHER);
    expect(list.body.items.some((item: IntakeSessionView) => item.id === draft.id)).toBe(false);
    expect(ai.suggest).not.toHaveBeenCalled();
  });

  it('persists normalized answers, rejects stale writes and drops dependent branches', async () => {
    let draft = await create({ answers: { asset: 'faucet', symptom: 'leak', leakWhen: 'always' } });
    const original = draft;
    draft = await patch(draft, { answers: { symptom: 'low_pressure' } });
    expect(draft.revision).toBe(original.revision + 1);
    expect(draft.answers.leakWhen).toBeUndefined();
    expect(draft.questions.some((question) => question.id === 'leakWhen')).toBe(false);
    expect((await call('get', `${ROOT}/${draft.id}`)).body.answers).toEqual(draft.answers);
    const stale = await call('patch', `${ROOT}/${draft.id}`, {
      expectedRevision: original.revision,
      description: 'Lost update',
    });
    expect(stale.status).toBe(409);
    expect(reason(stale)).toBe('INTAKE_REVISION_CONFLICT');
    expect(stale.body.error.details.currentRevision).toBe(draft.revision);
    const invalid = await call('patch', `${ROOT}/${draft.id}`, {
      expectedRevision: draft.revision,
      answers: { hazards: ['none', 'gas_smell'] },
    });
    expect(invalid.status).toBe(400);
    expect((await call('get', `${ROOT}/${draft.id}`)).body.revision).toBe(draft.revision);
    draft = await patch(draft, { answers: { symptom: null } });
    expect(draft.answers.symptom).toBeUndefined();
  });

  it('persists every selected plumbing part through review and publication', async () => {
    const draft = await create({
      answers: {
        asset: ['sink', 'faucet'],
        assetType: ['kitchen'],
        propertyType: 'apartment',
        workArea: ['kitchen'],
        quantity: 2,
        symptom: ['blocked', 'leak'],
        leakWhen: 'during_use',
        symptomSince: 'today',
        symptomFrequency: 'constant',
        materialsProvider: 'provider',
        urgency: 'regular',
      },
    });
    expect(draft.evaluation.canPublish).toBe(true);
    const resumed = (await call('get', `${ROOT}/${draft.id}`).expect(200)).body;
    expect(resumed.workItems[0].answers.asset).toEqual(['faucet', 'sink']);
    expect(resumed.answers.symptom).toEqual(['leak', 'blocked']);
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    const published = await call('post', '/v1/me/requests', payload(draft)).expect(201);
    expect(published.body.description).toContain('Tap or mixer, Washbasin or kitchen sink');
    const snapshot = await prisma.serviceRequestIntakeSnapshot.findUniqueOrThrow({
      where: { requestId: published.body.id },
    });
    expect(snapshot.snapshot.answers.asset).toEqual(resumed.answers.asset);
    expect(snapshot.snapshot.workItems[0].answers).toEqual(resumed.workItems[0].answers);
  });

  it('requires explicit review of a legacy scalar draft before upgrading its version', async () => {
    const draft = await ready({ answers: { asset: 'sink' } });
    await prisma.requestIntakeDraft.update({
      where: { id: draft.id },
      data: {
        templateVersion: '2026-12-12.1',
        answers: { ...draft.answers, asset: 'sink', locationDetails: 'Second bathroom' },
        workItems: [],
        status: 'REVIEWED',
        reviewedAt: new Date(),
        reviewedRevision: draft.revision,
      },
    });
    const resumed = (await call('get', `${ROOT}/${draft.id}`).expect(200)).body;
    expect(resumed.status).toBe('DRAFT');
    expect(resumed.reviewedRevision).toBeNull();
    expect(resumed.answers.asset).toEqual(['sink']);
    expect(resumed.questions).not.toContainEqual(
      expect.objectContaining({ id: 'locationDetails' }),
    );
    expect(resumed.review.summary.en).toContain('Second bathroom');
    expect(reason(await call('post', '/v1/me/requests', payload(draft)))).toBe(
      'INTAKE_TEMPLATE_CHANGED',
    );
    const upgraded = (
      await call('post', `${ROOT}/${draft.id}/review`, {
        expectedRevision: draft.revision,
      }).expect(200)
    ).body;
    expect(upgraded.templateVersion).toBe(draft.templateVersion);
    expect(upgraded.reviewedRevision).toBe(draft.revision + 1);
    expect(upgraded.workItems[0].answers.asset).toEqual(['sink']);
    expect(upgraded.workItems[0].answers.locationDetails).toBe('Second bathroom');
    await call('post', '/v1/me/requests', payload(draft)).expect(409);
    await call('post', '/v1/me/requests', payload(upgraded)).expect(201);
  });

  it('blocks incomplete and dangerous requests and never invokes AI on a safety hold', async () => {
    const draft = await create({ answers: { hazards: ['gas_smell'] } });
    expect(draft.evaluation.readiness).toBe('safety_hold');
    expect(draft.evaluation.canPublish).toBe(false);
    const assist = await call('post', `${ROOT}/${draft.id}/assist`, {
      expectedRevision: draft.revision,
      locale: 'ar',
    });
    expect(assist.status).toBe(200);
    expect(assist.body.result.mode).toBe('guided');
    expect(ai.suggest).not.toHaveBeenCalled();
    expect(rateLimits.consume).not.toHaveBeenCalled();
    expect(
      (await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }))
        .status,
    ).toBe(409);
    expect((await call('post', '/v1/me/requests', payload(draft))).status).toBe(409);
    const incomplete = await create();
    expect(
      (
        await call('post', `${ROOT}/${incomplete.id}/review`, {
          expectedRevision: incomplete.revision,
        })
      ).status,
    ).toBe(409);
    expect(await prisma.serviceRequestIntakeSnapshot.count({ where: { draftId: draft.id } })).toBe(
      0,
    );
  });

  it('rejects stale model replies, never writes suggestions and enforces the authenticated user budget', async () => {
    let draft = await create({ answers: { hazards: ['none'] } });
    const entered = deferred();
    const release = deferred();
    ai.suggest.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return guided;
    });
    const pending = call('post', `${ROOT}/${draft.id}/assist`, {
      expectedRevision: draft.revision,
      locale: 'en',
    }).then((response) => response);
    await entered.promise;
    try {
      draft = await patch(draft, { description: 'Changed while the model was running.' });
    } finally {
      release.resolve();
    }
    expect((await pending).status).toBe(409);
    const unchanged = { ...draft.answers };
    expect(
      (
        await call('post', `${ROOT}/${draft.id}/assist`, {
          expectedRevision: draft.revision,
          locale: 'en',
        })
      ).status,
    ).toBe(200);
    expect((await call('get', `${ROOT}/${draft.id}`)).body.answers).toEqual(unchanged);
    expect(rateLimits.consume).toHaveBeenCalledWith(
      expect.objectContaining({ identity: OWNER, limit: 30, windowMs: 60_000 }),
    );
    expect(rateLimits.consume).toHaveBeenCalledWith(
      expect.objectContaining({ identity: OWNER, limit: 180, windowMs: 3_600_000 }),
    );
    rateLimits.consume.mockResolvedValue({ isBlocked: true, secondsUntilBlockExpires: 60 });
    const calls = ai.suggest.mock.calls.length;
    expect(
      (
        await call('post', `${ROOT}/${draft.id}/assist`, {
          expectedRevision: draft.revision,
          locale: 'en',
        })
      ).status,
    ).toBe(429);
    expect(ai.suggest).toHaveBeenCalledTimes(calls);
  });

  it('invalidates review on any edit and keeps discarded drafts closed and out of resume lists', async () => {
    let draft = await reviewed();
    draft = await patch(draft, { description: 'A new observation requires a new review.' });
    expect(draft.status).toBe('DRAFT');
    expect(draft.reviewedRevision).toBeNull();
    expect(draft.reviewedAt).toBeNull();
    expect((await call('post', '/v1/me/requests', payload(draft))).status).toBe(409);
    const discarded = await call('post', `${ROOT}/${draft.id}/discard`, {
      expectedRevision: draft.revision,
    });
    expect(discarded.status).toBe(200);
    expect(discarded.body.status).toBe('DISCARDED');
    expect(
      (await call('get', ROOT)).body.items.some((item: IntakeSessionView) => item.id === draft.id),
    ).toBe(false);
    expect(
      (
        await call('patch', `${ROOT}/${draft.id}`, {
          expectedRevision: discarded.body.revision,
          description: 'Reopen',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call('post', `${ROOT}/${draft.id}/review`, {
          expectedRevision: discarded.body.revision,
        })
      ).status,
    ).toBe(409);
  });

  it('publishes the reviewed English scope, snapshot, event and outbox atomically while preserving legacy creation', async () => {
    const draft = await reviewed();
    const response = await call(
      'post',
      '/v1/me/requests',
      payload(draft, {
        description: 'Client override must never win',
        customServiceText: 'Unreviewed alternate scope',
      }),
    );
    expect(response.status).toBe(201);
    expect(response.body.description).toBe(draft.review.summary.en);
    expect(response.body.customServiceText).toBeNull();
    const stored = await prisma.serviceRequestIntakeSnapshot.findUnique({
      where: { requestId: response.body.id },
    });
    expect(stored.snapshot.review).toEqual(draft.review);
    expect(stored.snapshot.answers).toEqual(draft.answers);
    expect(stored.intakeRevision).toBe(draft.revision);
    expect(
      await prisma.serviceRequestEvent.count({
        where: { requestId: response.body.id, type: 'REQUEST_CREATED' },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateType: 'ServiceRequest', aggregateId: response.body.id },
      }),
    ).toBe(1);
    expect((await call('get', `${ROOT}/${draft.id}`)).body.status).toBe('SUBMITTED');
    expect(
      (
        await call('patch', `/v1/me/requests/${response.body.id}`, {
          description: 'Unreviewed replacement',
        })
      ).status,
    ).toBe(409);
    const legacy = await call('post', '/v1/me/requests', {
      customServiceText: 'Legacy general request',
      description: 'Legacy description',
      scheduleType: 'ASAP',
      manualAddress: { line1: '1 Test Street', city: 'Aleppo', country: 'SY' },
    });
    expect(legacy.status).toBe(201);
    expect(legacy.body.description).toBe('Legacy description');
    expect(
      await prisma.serviceRequestIntakeSnapshot.findUnique({
        where: { requestId: legacy.body.id },
      }),
    ).toBeNull();
  });

  it('persists an explicit unknown quantity through HTTP review and publication without unrelated carpentry hazards', async () => {
    const category = await prisma.serviceCategory.findUniqueOrThrow({
      where: { slug: 'carpentry' },
    });
    let draft = await create({
      categoryId: category.id,
      workType: 'install',
      description: 'Assemble a wardrobe in the bedroom.',
      answers: {
        propertyType: 'apartment',
        workArea: ['bedroom'],
        asset: 'wardrobe',
        itemSource: 'purchased',
        installationSite: 'prepared_location',
        materialsProvider: 'customer',
        urgency: 'regular',
      },
    });
    expect(draft.evaluation.missingRequiredIds).toEqual(['quantity']);
    draft = await patch(draft, { answers: { quantity: 'unknown' } });
    expect(draft.evaluation.canPublish).toBe(true);
    expect(draft.evaluation.readiness).toBe('inspection');
    expect(draft.questions.some((question) => question.id === 'hazards')).toBe(false);
    expect(draft.questions.some((question) => question.id === 'symptom')).toBe(false);
    expect((await call('get', `${ROOT}/${draft.id}`)).body.answers.quantity).toBe('unknown');
    expect(
      (await prisma.requestIntakeDraft.findUniqueOrThrow({ where: { id: draft.id } })).answers
        .quantity,
    ).toBe('unknown');
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    const published = await call(
      'post',
      '/v1/me/requests',
      payload(draft, { intakeLocale: 'ar' }),
    ).expect(201);
    expect(published.body.description).toContain('لا أعرف؛ يحتاج تأكيد المهني');
    const snapshot = await prisma.serviceRequestIntakeSnapshot.findUniqueOrThrow({
      where: { requestId: published.body.id },
    });
    expect(snapshot.snapshot.answers.quantity).toBe('unknown');
    expect(snapshot.snapshot.answers.hazards).toBeUndefined();
    expect(snapshot.snapshot.workItems[0].answers.installationSite).toBe('prepared_location');
  });

  it('persists installation-to-repair changes without leaking or resurrecting obsolete installation answers', async () => {
    const category = await prisma.serviceCategory.findUniqueOrThrow({
      where: { slug: 'carpentry' },
    });
    let draft = await create({
      categoryId: category.id,
      workType: 'install',
      description: 'Work on the wardrobe in the bedroom.',
      answers: {
        propertyType: 'apartment',
        workArea: ['bedroom'],
        asset: 'wardrobe',
        quantity: 1,
        itemSource: 'purchased',
        installationSite: 'existing_item',
        removalNeeded: 'yes',
        installationDetails: 'Prepare space for the new wardrobe.',
        materialsProvider: 'customer',
        urgency: 'regular',
      },
    });
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    draft = await patch(draft, { workType: 'repair' });
    expect(draft.status).toBe('DRAFT');
    expect(draft.reviewedRevision).toBeNull();
    expect(draft.evaluation.missingRequiredIds).toEqual(
      expect.arrayContaining(['symptom', 'symptomSince', 'symptomFrequency']),
    );
    expect(draft.questions.find((question) => question.id === 'asset')!.label.ar).toBe(
      'ما الذي تريد إصلاحه؟',
    );
    expect((await call('post', '/v1/me/requests', payload(draft))).status).toBe(409);
    const stored = await prisma.requestIntakeDraft.findUniqueOrThrow({ where: { id: draft.id } });
    for (const id of ['installationSite', 'removalNeeded', 'installationDetails', 'itemSource']) {
      expect(draft.answers[id]).toBeUndefined();
      expect(stored.workItems[0].answers[id]).toBeUndefined();
    }
    draft = await patch(draft, {
      answers: { symptom: ['worn'], symptomSince: 'unknown', symptomFrequency: 'constant' },
    });
    expect(draft.evaluation.canPublish).toBe(true);
    draft = await patch(draft, { workType: 'install' });
    expect(draft.evaluation.missingRequiredIds).toEqual(
      expect.arrayContaining(['installationSite', 'itemSource']),
    );
    expect(draft.answers.installationSite).toBeUndefined();
    expect(draft.answers.symptom).toBeUndefined();
    expect((await call('get', `${ROOT}/${draft.id}`)).body.answers).toEqual(draft.answers);
  });

  it('clears a saved negative safety answer when a new appliance hazard becomes relevant and requires a fresh confirmation', async () => {
    const category = await prisma.serviceCategory.findUniqueOrThrow({
      where: { slug: 'appliance-repair' },
    });
    let draft = await create({
      categoryId: category.id,
      workType: 'repair',
      description: 'Service an appliance in the kitchen.',
      answers: {
        propertyType: 'apartment',
        workArea: ['kitchen'],
        asset: 'washing_machine',
        assetType: 'front_load',
        quantity: 1,
        symptom: ['leak'],
        symptomSince: 'days',
        symptomFrequency: 'constant',
        materialsProvider: 'provider',
        urgency: 'regular',
        hazards: ['none'],
      },
    });
    expect(draft.evaluation.canPublish).toBe(true);
    draft = await patch(draft, {
      answers: {
        asset: 'oven',
        assetType: 'gas_oven',
        quantity: 2,
        symptom: ['not_heating'],
        symptomSince: 'today',
        symptomFrequency: 'during_use',
        hazards: ['none'],
      },
    });
    expect(draft.evaluation.missingRequiredIds).toEqual(['hazards']);
    expect(draft.answers.hazards).toBeUndefined();
    expect(
      draft.questions
        .find((question) => question.id === 'hazards')!
        .options!.map((option) => option.value),
    ).toEqual(['none', 'gas_smell', 'unknown']);
    expect(
      (await prisma.requestIntakeDraft.findUniqueOrThrow({ where: { id: draft.id } })).answers
        .hazards,
    ).toBeUndefined();
    expect((await call('get', `${ROOT}/${draft.id}`)).body.evaluation.missingRequiredIds).toEqual([
      'hazards',
    ]);
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      409,
    );
    draft = await patch(draft, { answers: { hazards: ['none'] } });
    expect(draft.evaluation.canPublish).toBe(true);
    expect(draft.answers.hazards).toEqual(['none']);
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    const published = await call('post', '/v1/me/requests', payload(draft)).expect(201);
    expect(
      (
        await prisma.serviceRequestIntakeSnapshot.findUniqueOrThrow({
          where: { requestId: published.body.id },
        })
      ).snapshot.answers.hazards,
    ).toEqual(['none']);
  });

  it('deduplicates parallel publication by intake identity and rejects a key bound to a different draft', async () => {
    const draft = await reviewed();
    const firstBody = payload(draft);
    const secondBody = payload(draft);
    const [first, second] = await Promise.all([
      call('post', '/v1/me/requests', firstBody),
      call('post', '/v1/me/requests', secondBody),
    ]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect((await call('post', '/v1/me/requests', firstBody)).body.id).toBe(first.body.id);
    expect((await call('post', '/v1/me/requests', payload(draft))).body.id).toBe(first.body.id);
    expect(await prisma.serviceRequestIntakeSnapshot.count({ where: { draftId: draft.id } })).toBe(
      1,
    );
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateType: 'ServiceRequest', aggregateId: first.body.id },
      }),
    ).toBe(1);
    const other = await reviewed();
    const original = await prisma.serviceRequest.findUnique({ where: { id: first.body.id } });
    const conflict = await call(
      'post',
      '/v1/me/requests',
      payload(other, { idempotencyKey: original.idempotencyKey }),
    );
    expect(conflict.status).toBe(409);
    expect(reason(conflict)).toBe('INTAKE_IDEMPOTENCY_CONFLICT');
    expect((await call('get', `${ROOT}/${other.id}`)).body.status).toBe('REVIEWED');
  });

  it('rolls back the draft claim, request, immutable snapshot and event when a late outbox write fails', async () => {
    const draft = await reviewed();
    const body = payload(draft);
    jest
      .spyOn(outbox, 'enqueue')
      .mockRejectedValueOnce(new Error('Synthetic final insert failure'));
    const failed = await call('post', '/v1/me/requests', body);
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain('Synthetic final insert failure');
    expect((await call('get', `${ROOT}/${draft.id}`)).body.status).toBe('REVIEWED');
    expect(
      await prisma.serviceRequest.count({
        where: { seekerUserId: OWNER, idempotencyKey: body.idempotencyKey },
      }),
    ).toBe(0);
    expect(await prisma.serviceRequestIntakeSnapshot.count({ where: { draftId: draft.id } })).toBe(
      0,
    );
    expect((await call('post', '/v1/me/requests', body)).status).toBe(201);
  });

  it('enforces database review nullability and immutable published snapshots', async () => {
    const draft = await ready();
    await expect(
      prisma.$executeRaw`UPDATE "RequestIntakeDraft" SET "status" = 'REVIEWED', "reviewedRevision" = NULL, "reviewedAt" = NOW() WHERE "id" = ${draft.id}`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`UPDATE "RequestIntakeDraft" SET "status" = 'SUBMITTED', "reviewedRevision" = NULL, "reviewedAt" = NOW() WHERE "id" = ${draft.id}`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`UPDATE "RequestIntakeDraft" SET "status" = 'REVIEWED', "reviewedRevision" = ${draft.revision + 1}, "reviewedAt" = NOW() WHERE "id" = ${draft.id}`,
    ).rejects.toThrow();
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    const publication = await call('post', '/v1/me/requests', payload(draft)).expect(201);
    await expect(
      prisma.serviceRequestIntakeSnapshot.update({
        where: { requestId: publication.body.id },
        data: { snapshot: {} },
      }),
    ).rejects.toThrow();
    expect(
      (
        await prisma.serviceRequestIntakeSnapshot.findUnique({
          where: { requestId: publication.body.id },
        })
      ).snapshot.review,
    ).toEqual(draft.review);
  });

  it('holds the publication claim across competing edits with no review-to-publish race window', async () => {
    const draft = await reviewed();
    const entered = deferred();
    const release = deferred();
    const original = requestRepo.create.bind(requestRepo);
    jest.spyOn(requestRepo, 'create').mockImplementationOnce(async (...args: unknown[]) => {
      entered.resolve();
      await release.promise;
      return original(...args);
    });
    const publishing = call('post', '/v1/me/requests', payload(draft)).then((response) => response);
    await entered.promise;
    const editing = call('patch', `${ROOT}/${draft.id}`, {
      expectedRevision: draft.revision,
      description: 'Competing edit after claim',
    }).then((response) => response);
    release.resolve();
    const [published, edited] = await Promise.all([publishing, editing]);
    expect(published.status).toBe(201);
    expect(edited.status).toBe(409);
    expect(published.body.description).toBe(draft.review.summary.en);
    expect((await call('get', `${ROOT}/${draft.id}`)).body.revision).toBe(draft.revision);
    const second = await reviewed();
    const changed = await patch(second, { description: 'Edit wins before publication claim' });
    expect((await call('post', '/v1/me/requests', payload(second))).status).toBe(409);
    expect((await call('post', '/v1/me/requests', payload(changed))).status).toBe(409);
  });

  it('validates paired metadata, category and current revision and publishes native Arabic inspection scope', async () => {
    const draft = await reviewed();
    const missingRevision = { ...payload(draft), intakeRevision: undefined };
    const missingId = { ...payload(draft), intakeId: undefined };
    expect((await call('post', '/v1/me/requests', missingRevision)).status).toBe(400);
    expect((await call('post', '/v1/me/requests', missingId)).status).toBe(400);
    expect(
      (await call('post', '/v1/me/requests', payload(draft, { categoryId: otherCategoryId })))
        .status,
    ).toBe(400);
    expect(
      (
        await call(
          'post',
          '/v1/me/requests',
          payload(draft, { intakeRevision: draft.revision + 1 }),
        )
      ).status,
    ).toBe(409);
    const ar = await ready({
      workType: 'inspect',
      description: 'أحتاج معاينة تسرب أسفل حوض المطبخ.',
    });
    await call('post', `${ROOT}/${ar.id}/review`, { expectedRevision: ar.revision }).expect(200);
    const published = await call(
      'post',
      '/v1/me/requests',
      payload(ar, { intakeLocale: 'ar' }),
    ).expect(201);
    expect(published.body.description).toBe(ar.review.summary.ar);
    expect(published.body.description).toMatch(/[\u0600-\u06ff]/);
    expect(
      (await call('post', '/v1/me/requests', payload(ar, { intakeRevision: ar.revision + 1 })))
        .status,
    ).toBe(409);
  });

  const mixedWorkItems = () => [
    {
      id: 'repair-fan',
      workType: 'repair',
      answers: {
        asset: ['fan'],
        assetType: 'ceiling',
        quantity: 1,
        workArea: ['bedroom'],
        locationDetails: 'Main bedroom',
        symptom: ['no_power', 'noise'],
        symptomSince: 'days',
        symptomFrequency: 'constant',
        faultExtent: 'one_item',
        materialsProvider: 'provider',
      },
    },
    {
      id: 'install-lights',
      workType: 'install',
      answers: {
        asset: ['lighting'],
        assetType: 'spotlights',
        quantity: 4,
        workArea: ['living_room', 'entrance'],
        existingConnections: 'ready',
        installationSite: 'prepared_location',
        materialsProvider: 'customer',
      },
    },
  ];
  const mixedInput = () => ({
    categoryId: otherCategoryId,
    workType: 'repair',
    description: 'Repair the bedroom fan and install four lights.',
    answers: { hazards: ['none'], propertyType: 'apartment', urgency: 'regular' },
    workItems: mixedWorkItems(),
  });

  it('persists, resumes, reviews and publishes independent mixed actions with every provider-visible detail', async () => {
    let draft = await create(mixedInput());
    expect(draft.evaluation.canPublish).toBe(true);
    expect(draft.workItems).toHaveLength(2);
    const stored = await prisma.requestIntakeDraft.findUnique({ where: { id: draft.id } });
    expect(stored.workItems).toEqual(mixedWorkItems());
    expect((await call('get', `${ROOT}/${draft.id}`)).body.workItems).toEqual(draft.workItems);
    expect((await call('get', `${ROOT}/${draft.id}`, undefined, OTHER)).status).toBe(404);
    // Older clients may edit the overall narrative without deleting secondary work.
    draft = await patch(draft, { description: 'Same two jobs with a revised narrative.' });
    expect(draft.workItems).toHaveLength(2);
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    const updatedItems = mixedWorkItems();
    updatedItems[1]!.answers.quantity = 5;
    draft = await patch(draft, { workItems: updatedItems });
    expect(draft.status).toBe('DRAFT');
    expect(draft.reviewedRevision).toBeNull();
    expect((await call('post', '/v1/me/requests', payload(draft))).status).toBe(409);
    await call('post', `${ROOT}/${draft.id}/review`, { expectedRevision: draft.revision }).expect(
      200,
    );
    const published = await call('post', '/v1/me/requests', payload(draft)).expect(201);
    expect(published.body.description).toBe(draft.review.summary.en);
    expect(published.body.description).toContain('Item 1: Repair a fault');
    expect(published.body.description).toContain('Item 2: New installation');
    expect(published.body.description).toContain('Main bedroom');
    expect(published.body.description).toContain('Living room');
    const snapshot = await prisma.serviceRequestIntakeSnapshot.findUnique({
      where: { requestId: published.body.id },
    });
    expect(snapshot.snapshot.workItems).toEqual(updatedItems);
    expect(
      snapshot.snapshot.review.workItems[0].observations.some(
        (observation: any) => observation.questionId === 'symptom',
      ),
    ).toBe(true);
    expect(
      snapshot.snapshot.review.workItems[1].observations.some(
        (observation: any) => observation.questionId === 'symptom',
      ),
    ).toBe(false);
    expect(
      (
        await call('patch', `${ROOT}/${draft.id}`, {
          expectedRevision: draft.revision,
          workItems: [updatedItems[0]],
        })
      ).status,
    ).toBe(409);
  });

  it('rejects invalid item collections through real nested DTO validation without mutating the draft', async () => {
    const draft = await create(mixedInput());
    const invalid = [
      [],
      [mixedWorkItems()[0], mixedWorkItems()[0]],
      [{ ...mixedWorkItems()[0], id: '__proto__' }],
      [{ ...mixedWorkItems()[0], evaluation: { canPublish: true } }],
      [{ ...mixedWorkItems()[0], answers: { hazards: ['none'] } }],
      Array.from({ length: 13 }, (_, index) => ({ ...mixedWorkItems()[0], id: `item-${index}` })),
    ];
    for (const workItems of invalid) {
      const rejected = await call('patch', `${ROOT}/${draft.id}`, {
        expectedRevision: draft.revision,
        workItems,
      });
      expect(rejected.status).toBe(400);
    }
    const unchanged = (await call('get', `${ROOT}/${draft.id}`)).body;
    expect(unchanged.revision).toBe(draft.revision);
    expect(unchanged.workItems).toEqual(draft.workItems);
  });

  it('binds AI assistance to the selected item without inheriting another item observations', async () => {
    const draft = await create(mixedInput());
    const response = await call('post', `${ROOT}/${draft.id}/assist`, {
      expectedRevision: draft.revision,
      locale: 'en',
      workItemId: 'install-lights',
    }).expect(200);
    expect(response.body.result.workItemId).toBe('install-lights');
    expect(ai.suggest).toHaveBeenCalledWith(
      expect.objectContaining({
        workType: 'install',
        answers: expect.objectContaining({ asset: ['lighting'], quantity: 4 }),
      }),
    );
    expect(ai.suggest.mock.calls[0][0].answers.symptom).toBeUndefined();
    expect(
      ai.suggest.mock.calls[0][0].questions.some((question: any) => question.id === 'symptom'),
    ).toBe(false);
    expect(
      (
        await call('post', `${ROOT}/${draft.id}/assist`, {
          expectedRevision: draft.revision,
          locale: 'en',
          workItemId: 'absent-item',
        })
      ).status,
    ).toBe(400);
  });
  it('resumes pre-migration single-item rows whose workItems default is empty', async () => {
    const original = await ready();
    await prisma.requestIntakeDraft.update({ where: { id: original.id }, data: { workItems: [] } });
    const resumed = (await call('get', `${ROOT}/${original.id}`).expect(200))
      .body as IntakeSessionView;
    expect(resumed.answers).toEqual(original.answers);
    expect(resumed.workItems).toHaveLength(1);
    expect(resumed.workItems![0]!.id).toBe('primary');
    expect(resumed.evaluation.canPublish).toBe(true);
    const upgraded = await patch(resumed, {
      description: 'The saved legacy scope remains available.',
    });
    const stored = await prisma.requestIntakeDraft.findUnique({ where: { id: upgraded.id } });
    expect(stored.workItems).toHaveLength(1);
    expect(upgraded.answers).toEqual(original.answers);
  });
});
