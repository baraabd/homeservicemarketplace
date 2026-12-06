/* eslint-disable @typescript-eslint/no-require-imports -- Database modules load only inside the DB gate. */
import { Test } from '@nestjs/testing';
import { APP_FILTER, Reflector } from '@nestjs/core';
import {
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import request from 'supertest';
import type { PrismaClient } from '@homeservicemarketplace/database';
import type {
  ProviderProfileCorrection,
  ProviderProfileCorrectionsView,
  RequestProviderProfileCorrection,
} from '@homeservicemarketplace/contracts';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

// Real HTTP, DTOs, permissions, profile editing, audit/outbox and PostgreSQL
// transactions. Only session authentication/CSRF are supplied by this harness;
// the browser acceptance suite exercises real cookie authentication separately.
const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
let actor: { id: string; roles: string[] } | null = null;
class PrincipalGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (!actor) throw new UnauthorizedException({ code: 'UNAUTHORIZED' });
    context.switchToHttp().getRequest().user = actor;
    return true;
  }
}
class CsrfHarnessGuard implements CanActivate {
  canActivate() {
    return true;
  }
}

dbDescribe('Post-acceptance profile corrections (real PostgreSQL and HTTP)', () => {
  jest.setTimeout(180_000);
  const owner = 'correction-owner';
  const otherOwner = 'correction-other-owner';
  const reviewer = 'correction-reviewer';
  const profileId = 'correction-profile';
  const adminBase = `/v1/admin/providers/${profileId}/profile-corrections`;
  const providerBase = '/v1/me/provider/profile-corrections';
  let isolated: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let outbox: import('../../src/infrastructure/outbox/outbox.repository').OutboxRepository;
  let capabilities: import('../../src/modules/provider/capability/provider-capability.service').ProviderCapabilityService;
  let defaults: import('../../src/modules/provider/onboarding/market/onboarding-defaults.service').ProviderOnboardingDefaultsService;

  const asAdmin = () => {
    actor = { id: reviewer, roles: ['admin'] };
  };
  const asProvider = (id = owner) => {
    actor = { id, roles: ['provider'] };
  };
  const adminView = async (): Promise<ProviderProfileCorrectionsView> => {
    asAdmin();
    return (await request(http).get(adminBase).expect(200)).body;
  };
  const providerView = async (): Promise<ProviderProfileCorrectionsView> => {
    asProvider();
    return (await request(http).get(providerBase).expect(200)).body;
  };
  const requestCorrection = async (
    fields: RequestProviderProfileCorrection['fields'] = ['yearsOfExperience', 'professionSince'],
  ) => {
    const view = await adminView();
    const command: RequestProviderProfileCorrection = {
      fields,
      expectedRevision: view.revision,
      idempotencyKey: `request-${fields.join('-')}`,
      reasonCode: 'INCOMPLETE_PROFILE',
      providerMessage: 'Please correct the selected profile fields.',
    };
    const response = await request(http).post(adminBase).send(command).expect(200);
    return { command, row: response.body.view.requests[0] as ProviderProfileCorrection };
  };
  const submitCorrection = async (
    row: ProviderProfileCorrection,
    values = { yearsOfExperience: 5, professionSince: '2016-01-01' },
  ) => {
    asProvider();
    const command = {
      expectedRevision: row.revision,
      idempotencyKey: 'submit-example',
      values,
      responseMessage: 'Five years of active work.',
    };
    const response = await request(http)
      .post(`${providerBase}/${row.id}/submit`)
      .send(command)
      .expect(200);
    return { command, row: response.body.view.requests[0] as ProviderProfileCorrection };
  };
  const decision = (
    row: ProviderProfileCorrection,
    action: 'APPROVED' | 'REJECTED' = 'APPROVED',
  ) => ({
    expectedRevision: row.revision,
    idempotencyKey: `decision-${action}`,
    decision: action,
    reasonCode: action === 'APPROVED' ? 'CORRECTION_ACCEPTED' : 'CORRECTION_INCOMPLETE',
    providerMessage:
      action === 'APPROVED'
        ? 'The correction was checked and accepted.'
        : 'The response did not answer the requested correction.',
  });

  beforeAll(async () => {
    isolated = await createIsolatedDatabase('profile_corrections');
    prisma = isolated.prisma;
    const { PrismaService } = require('../../src/infrastructure/prisma/prisma.service');
    const { TransactionRunner } = require('../../src/infrastructure/prisma/transaction.runner');
    const { OutboxRepository } = require('../../src/infrastructure/outbox/outbox.repository');
    const {
      AuditEventRepository,
    } = require('../../src/infrastructure/persistence/iam/audit-event.repository');
    const { RoleRepository } = require('../../src/infrastructure/persistence/iam/role.repository');
    const { UserRepository } = require('../../src/infrastructure/persistence/iam/user.repository');
    const {
      ProviderProfileRepository,
    } = require('../../src/infrastructure/persistence/bids/provider-profile.repository');
    const {
      ServiceCategoryRepository,
    } = require('../../src/infrastructure/persistence/services/service-category.repository');
    const {
      PlatformSettingRepository,
    } = require('../../src/infrastructure/persistence/settings/platform-setting.repository');
    const {
      ProviderProfileCorrectionService,
    } = require('../../src/modules/provider/profile-corrections/profile-correction.service');
    const {
      AdminProviderProfileCorrectionController,
      ProviderProfileCorrectionController,
    } = require('../../src/modules/provider/profile-corrections/profile-correction.controller');
    const { ProviderController } = require('../../src/modules/provider/provider.controller');
    const { ProviderService } = require('../../src/modules/provider/provider.service');
    const {
      ProviderOnboardingService,
    } = require('../../src/modules/provider/onboarding/provider-onboarding.service');
    const {
      ProviderCapabilityService,
    } = require('../../src/modules/provider/capability/provider-capability.service');
    const {
      MarketRegistryService,
    } = require('../../src/modules/provider/onboarding/market/market-registry.service');
    const {
      ProviderOnboardingDefaultsService,
    } = require('../../src/modules/provider/onboarding/market/onboarding-defaults.service');
    const { AdminAuditService } = require('../../src/modules/admin/admin-audit.service');
    const { AuditService } = require('../../src/modules/iam/audit/audit.service');
    const {
      PermissionResolverService,
    } = require('../../src/modules/iam/authorization/services/permission-resolver.service');
    const { AppConfigService } = require('../../src/config/app-config.service');
    const { RedisService } = require('../../src/infrastructure/redis/redis.service');
    const { JwtAuthGuard } = require('../../src/modules/iam/authentication/guards/jwt-auth.guard');
    const { CsrfGuard } = require('../../src/modules/iam/authentication/guards/csrf.guard');
    const { AllExceptionsFilter } = require('../../src/infrastructure/http/all-exceptions.filter');
    const config = { isProduction: false, get: (key: string) => key === 'WORK_ACCESS_ENFORCED' };
    const moduleRef = await Test.createTestingModule({
      controllers: [
        AdminProviderProfileCorrectionController,
        ProviderProfileCorrectionController,
        ProviderController,
      ],
      providers: [
        ProviderProfileCorrectionService,
        ProviderService,
        ProviderOnboardingService,
        ProviderCapabilityService,
        MarketRegistryService,
        ProviderOnboardingDefaultsService,
        PlatformSettingRepository,
        ServiceCategoryRepository,
        ProviderProfileRepository,
        UserRepository,
        RoleRepository,
        PermissionResolverService,
        AdminAuditService,
        AuditService,
        AuditEventRepository,
        TransactionRunner,
        OutboxRepository,
        Reflector,
        { provide: PrismaService, useValue: { client: prisma } },
        { provide: AppConfigService, useValue: config },
        {
          provide: RedisService,
          useValue: {
            getClient: () => {
              throw new Error('Sensitive correction permissions must not use a cache.');
            },
          },
        },
        { provide: AllExceptionsFilter, useValue: new AllExceptionsFilter(config) },
        { provide: APP_FILTER, useExisting: AllExceptionsFilter },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(PrincipalGuard)
      .overrideGuard(CsrfGuard)
      .useClass(CsrfHarnessGuard)
      .compile();
    app = moduleRef.createNestApplication();
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = app.getHttpServer();
    outbox = app.get(OutboxRepository);
    capabilities = app.get(ProviderCapabilityService);
    defaults = app.get(ProviderOnboardingDefaultsService);
    for (const name of ['admin', 'provider'])
      await prisma.role.create({ data: { id: `role-${name}`, name } });
    for (const key of ['user:read:any', 'verification:decide'])
      await prisma.permission.create({ data: { id: key, key } });
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    // This suite owns an isolated database, including every row removed here.
    await prisma.notification.deleteMany();
    await prisma.auditEvent.deleteMany();
    await prisma.outboxEvent.deleteMany();
    await prisma.providerProfile.deleteMany();
    await prisma.user.deleteMany();
    for (const permissionId of ['user:read:any', 'verification:decide'])
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: 'role-admin', permissionId } },
        update: {},
        create: { roleId: 'role-admin', permissionId },
      });
    for (const id of [owner, otherOwner, reviewer]) {
      await prisma.user.create({
        data: {
          id,
          email: `${id}@example.test`,
          firstName: 'Synthetic',
          lastName: 'Fixture',
          status: 'ACTIVE',
          isActive: true,
          emailVerifiedAt: new Date(),
        },
      });
      await prisma.userRole.create({
        data: { userId: id, roleId: id === reviewer ? 'role-admin' : 'role-provider' },
      });
    }
    for (const [id, userId] of [
      [profileId, owner],
      ['other-profile', otherOwner],
    ])
      await prisma.providerProfile.create({
        data: {
          id,
          userId,
          displayName: 'Original Provider',
          initials: 'OP',
          bio: 'Original biography',
          headline: 'Original headline',
          status: 'ACTIVE',
          onboardingState: 'ACCEPTED',
          verificationState: 'UNVERIFIED',
          standingState: 'GOOD',
        },
      });
    await prisma.providerWorkAccessGrant.create({
      data: {
        id: 'legacy-work-grant',
        providerProfileId: profileId,
        status: 'ACTIVE',
        source: 'LEGACY_BACKFILL',
        reason: 'LEGACY_APPROVED',
        grantedAt: new Date('2026-01-01T00:00:00Z'),
      },
    });
    asAdmin();
  });

  afterAll(async () => {
    await app?.close();
    await isolated?.dispose();
  });

  it('requests, receives, submits and approves a legacy provider correction without inventing onboarding or changing access', async () => {
    const { ProviderCapability } = require('@homeservicemarketplace/contracts');
    const original = await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } });
    const grants = await prisma.providerWorkAccessGrant.findMany({
      where: { providerProfileId: profileId },
    });
    expect(await capabilities.can(owner, ProviderCapability.SubmitBid)).toBe(true);
    const requested = await requestCorrection();
    expect(requested.row.status).toBe('REQUESTED');
    const seen = await providerView();
    expect(seen.requests[0]).toMatchObject({
      providerMessage: requested.command.providerMessage,
      availableActions: ['submit'],
      previousValues: { yearsOfExperience: null, professionSince: null },
    });
    const submitted = await submitCorrection(requested.row);
    expect(submitted.row).toMatchObject({
      status: 'SUBMITTED',
      proposedValues: { yearsOfExperience: 5, professionSince: '2016-01-01' },
      availableActions: [],
    });
    expect(await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } })).toEqual(
      original,
    );
    expect(await capabilities.can(owner, ProviderCapability.SubmitBid)).toBe(true);
    asAdmin();
    const command = decision(submitted.row);
    const approved = await request(http)
      .post(`${adminBase}/${submitted.row.id}/decide`)
      .send(command)
      .expect(200);
    expect(approved.body.view.current).toMatchObject({
      yearsOfExperience: 5,
      professionSince: '2016-01-01',
    });
    expect(approved.body.view.requests[0]).toMatchObject({
      status: 'APPROVED',
      decisionMessage: command.providerMessage,
      availableActions: [],
    });
    const profile = await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } });
    expect(profile).toMatchObject({
      status: 'ACTIVE',
      onboardingState: 'ACCEPTED',
      verificationState: 'UNVERIFIED',
      standingState: 'GOOD',
      verified: false,
    });
    expect(
      await prisma.providerOnboardingSubmission.count({ where: { providerProfileId: profileId } }),
    ).toBe(0);
    expect(
      await prisma.providerWorkAccessGrant.findMany({ where: { providerProfileId: profileId } }),
    ).toEqual(grants);
    expect(await capabilities.can(owner, ProviderCapability.SubmitBid)).toBe(true);
    const notifications = await prisma.notification.findMany({ orderBy: { createdAt: 'asc' } });
    expect(notifications.map((item) => item.userId)).toEqual([owner, reviewer, owner]);
    expect(notifications[0].deepLink).toBe('/provider/profile-corrections');
    expect(notifications[1].deepLink).toBe(
      `/admin/providers/${profileId}?reviewTab=SERVICES_EXPERIENCE`,
    );
    expect(await prisma.outboxEvent.count({ where: { aggregateId: requested.row.id } })).toBe(3);
    const { AdminProviderReviewEventsHandler } =
      require('../../src/modules/admin/provider-review/provider-review.events-handler') as typeof import('../../src/modules/admin/provider-review/provider-review.events-handler');
    const realtime = { publishFor: jest.fn() };
    const handler = new AdminProviderReviewEventsHandler(realtime as never);
    const events = await prisma.outboxEvent.findMany({
      where: { aggregateId: requested.row.id },
      orderBy: { createdAt: 'asc' },
    });
    for (const [index, event] of events.entries()) {
      expect(handler.eventTypes).toContain(event.eventType);
      const delivery = await prisma.$transaction((db) => handler.handle(event, db));
      expect(realtime.publishFor).toHaveBeenCalledTimes(index);
      await delivery?.afterCommit?.();
    }
    expect(realtime.publishFor.mock.calls.map((call) => call[0])).toEqual([owner, reviewer, owner]);
    expect(realtime.publishFor).toHaveBeenCalledWith(
      reviewer,
      'notification.created',
      expect.objectContaining({
        id: notifications[1].id,
        deepLink: `/admin/providers/${profileId}?reviewTab=SERVICES_EXPERIENCE`,
      }),
      { actorUserId: owner },
    );
    expect(realtime.publishFor).toHaveBeenCalledWith(
      owner,
      'notification.created',
      expect.objectContaining({
        id: notifications[0].id,
        deepLink: '/provider/profile-corrections',
      }),
      { actorUserId: reviewer },
    );
    expect((await prisma.auditEvent.findMany()).map((item) => item.type)).toEqual(
      expect.arrayContaining([
        'ADMIN_PROFILE_CORRECTION_REQUESTED',
        'PROVIDER_PROFILE_CORRECTION_SUBMITTED',
        'ADMIN_PROFILE_CORRECTION_APPROVED',
      ]),
    );
    expect(JSON.stringify((await providerView()).requests[0])).not.toMatch(
      /requestHash|IdempotencyKey|requestedByUserId/,
    );
  });

  it('returns exact idempotent receipts and rejects key reuse with another payload', async () => {
    const created = await requestCorrection();
    expect(
      (await request(http).post(adminBase).send(created.command).expect(200)).body.changed,
    ).toBe(false);
    await request(http)
      .post(adminBase)
      .send({ ...created.command, providerMessage: 'Different content' })
      .expect(409);
    const submitted = await submitCorrection(created.row);
    expect(
      (
        await request(http)
          .post(`${providerBase}/${created.row.id}/submit`)
          .send(submitted.command)
          .expect(200)
      ).body.changed,
    ).toBe(false);
    await request(http)
      .post(`${providerBase}/${created.row.id}/submit`)
      .send({
        ...submitted.command,
        values: { yearsOfExperience: 6, professionSince: '2016-01-01' },
      })
      .expect(409);
    asAdmin();
    const command = decision(submitted.row);
    await request(http).post(`${adminBase}/${created.row.id}/decide`).send(command).expect(200);
    expect(
      (await request(http).post(`${adminBase}/${created.row.id}/decide`).send(command).expect(200))
        .body.changed,
    ).toBe(false);
    await request(http)
      .post(`${adminBase}/${created.row.id}/decide`)
      .send({ ...command, decision: 'REJECTED' })
      .expect(409);
    expect(await prisma.notification.count()).toBe(3);
    expect(await prisma.auditEvent.count()).toBe(3);
  });

  it('blocks direct PATCH bypass while a requested field is waiting, and permits unrelated profile edits', async () => {
    const { row } = await requestCorrection(['bio']);
    asProvider();
    const bypass = await request(http)
      .patch('/v1/me/provider/profile')
      .send({ bio: 'Bypassed' })
      .expect(409);
    expect(bypass.body.error.details.reason).toBe('PROFILE_CORRECTION_REQUIRES_APPROVAL');
    await request(http)
      .patch('/v1/me/provider/profile')
      .send({ headline: 'An unrelated edit' })
      .expect(200);
    const submitted = await request(http)
      .post(`${providerBase}/${row.id}/submit`)
      .send({
        expectedRevision: row.revision,
        idempotencyKey: 'submit-biography',
        values: { bio: 'Proposed biography' },
      })
      .expect(200);
    await request(http).patch('/v1/me/provider/profile').send({ bio: 'Second bypass' }).expect(409);
    asAdmin();
    await request(http)
      .post(`${adminBase}/${row.id}/decide`)
      .send(decision(submitted.body.view.requests[0]))
      .expect(200);
    expect(
      await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } }),
    ).toMatchObject({ bio: 'Proposed biography', headline: 'An unrelated edit' });
  });

  it('does not silently fill an accepted or actively reviewed headline from onboarding defaults', async () => {
    await prisma.providerProfile.update({ where: { id: profileId }, data: { headline: null } });
    await prisma.providerOnboardingDraft.create({
      data: {
        providerProfileId: profileId,
        currentStep: 'PROFILE',
        policyVersion: 'synthetic-test',
      },
    });
    await defaults.apply(profileId, { suggestedTitle: 'A generated headline' });
    expect(
      (await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } })).headline,
    ).toBeNull();
    await requestCorrection(['headline']);
    // A separate administrative transition may reopen onboarding. It must not
    // bypass a still-active field review or mutate the approved source value.
    await prisma.providerProfile.update({
      where: { id: profileId },
      data: { status: 'REJECTED', onboardingState: 'RETURNED' },
    });
    await defaults.apply(profileId, { suggestedTitle: 'A second generated headline' });
    expect(
      (await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } })).headline,
    ).toBeNull();
  });

  it('keeps old values on rejection/cancellation and supports a fresh explicit request', async () => {
    const requested = await requestCorrection();
    const submitted = await submitCorrection(requested.row);
    asAdmin();
    await request(http)
      .post(`${adminBase}/${requested.row.id}/decide`)
      .send(decision(submitted.row, 'REJECTED'))
      .expect(200);
    expect((await providerView()).requests[0]).toMatchObject({
      status: 'REJECTED',
      decisionMessage: expect.stringContaining('did not answer'),
      availableActions: [],
    });
    const view = await adminView();
    expect(view.canRequest).toBe(true);
    const created = await request(http)
      .post(adminBase)
      .send({
        ...requested.command,
        expectedRevision: view.revision,
        idempotencyKey: 'new-request-example',
      })
      .expect(200);
    const next = created.body.view.requests[0] as ProviderProfileCorrection;
    const command = {
      expectedRevision: next.revision,
      idempotencyKey: 'cancel-new-request',
      reasonCode: 'REQUEST_WITHDRAWN',
      providerMessage: 'The correction is no longer needed.',
    };
    const cancelled = await request(http)
      .post(`${adminBase}/${next.id}/cancel`)
      .send(command)
      .expect(200);
    expect(cancelled.body.view.requests[0].status).toBe('CANCELLED');
    expect(
      (await request(http).post(`${adminBase}/${next.id}/cancel`).send(command).expect(200)).body
        .changed,
    ).toBe(false);
    asProvider();
    await request(http)
      .post(`${providerBase}/${next.id}/submit`)
      .send({
        expectedRevision: next.revision,
        idempotencyKey: 'late-submit-example',
        values: { yearsOfExperience: 5, professionSince: null },
      })
      .expect(409);
    expect(
      await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } }),
    ).toMatchObject({ yearsOfExperience: null, professionSince: null, status: 'ACTIVE' });
  });

  it('rejects unauthorized, foreign, self-reviewed and stale-permission commands', async () => {
    actor = null;
    await request(http).get(adminBase).expect(401);
    const { row } = await requestCorrection();
    asProvider(otherOwner);
    await request(http)
      .post(`${providerBase}/${row.id}/submit`)
      .send({
        expectedRevision: row.revision,
        idempotencyKey: 'foreign-example',
        values: { yearsOfExperience: 5, professionSince: null },
      })
      .expect(404);
    await prisma.userRole.create({ data: { userId: owner, roleId: 'role-admin' } });
    actor = { id: owner, roles: ['provider', 'admin'] };
    expect((await request(http).get(adminBase).expect(200)).body.unavailableReason).toBe(
      'SELF_REVIEW',
    );
    await request(http)
      .post(`${adminBase}/${row.id}/cancel`)
      .send({
        expectedRevision: row.revision,
        idempotencyKey: 'self-cancel-example',
        reasonCode: 'OTHER',
        providerMessage: 'Self cancellation attempt.',
      })
      .expect(403);
    asAdmin();
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId: 'role-admin', permissionId: 'verification:decide' } },
    });
    expect((await request(http).get(adminBase).expect(200)).body.canRequest).toBe(false);
    await request(http)
      .post(`${adminBase}/${row.id}/cancel`)
      .send({
        expectedRevision: row.revision,
        idempotencyKey: 'revoked-example',
        reasonCode: 'OTHER',
        providerMessage: 'Revoked permission attempt.',
      })
      .expect(403);
    await prisma.userRole.delete({
      where: { userId_roleId: { userId: reviewer, roleId: 'role-admin' } },
    });
    await request(http).get(adminBase).expect(403);
  });

  it('rejects extra fields, incomplete experience, invalid dates and stale create/review content', async () => {
    const view = await adminView();
    const base = {
      expectedRevision: view.revision,
      idempotencyKey: 'validation-request',
      reasonCode: 'INCOMPLETE_PROFILE',
      providerMessage: 'Correct the experience.',
    };
    await request(http)
      .post(adminBase)
      .send({ ...base, fields: ['yearsOfExperience'] })
      .expect(400);
    await request(http)
      .post(adminBase)
      .send({ ...base, fields: ['status'] })
      .expect(400);
    await prisma.providerProfile.update({
      where: { id: profileId },
      data: { headline: 'Concurrent approved data edit' },
    });
    await request(http)
      .post(adminBase)
      .send({ ...base, fields: ['yearsOfExperience', 'professionSince'] })
      .expect(409);
    const requested = await requestCorrection();
    asProvider();
    for (const values of [
      { yearsOfExperience: 5 },
      { yearsOfExperience: null, professionSince: null },
      { yearsOfExperience: 1, professionSince: '2099-01-01' },
      { yearsOfExperience: 5, professionSince: null, bio: 'unrequested' },
      { yearsOfExperience: 5, professionSince: null, status: 'ACTIVE' },
    ])
      await request(http)
        .post(`${providerBase}/${requested.row.id}/submit`)
        .send({
          expectedRevision: requested.row.revision,
          idempotencyKey: 'invalid-response',
          values,
        })
        .expect(400);
    const submitted = await submitCorrection(requested.row);
    // Simulate an out-of-band maintenance writer; a stale reviewer still cannot overwrite it.
    await prisma.providerProfile.update({
      where: { id: profileId },
      data: { yearsOfExperience: 2 },
    });
    asAdmin();
    const result = await request(http)
      .post(`${adminBase}/${submitted.row.id}/decide`)
      .send(decision(submitted.row))
      .expect(409);
    expect(result.body.error.details.reason).toBe('PROFILE_CORRECTION_BASE_CHANGED');
    expect((await adminView()).requests[0].availableActions).not.toContain('approve');
  });

  it('rolls back profile, decision, audit and notification together when outbox persistence fails', async () => {
    const requested = await requestCorrection();
    const submitted = await submitCorrection(requested.row);
    asAdmin();
    jest.spyOn(outbox, 'enqueue').mockRejectedValueOnce(new Error('Synthetic outbox failure'));
    await request(http)
      .post(`${adminBase}/${submitted.row.id}/decide`)
      .send(decision(submitted.row))
      .expect(500);
    expect(
      await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } }),
    ).toMatchObject({ yearsOfExperience: null, professionSince: null });
    expect(
      await prisma.providerProfileCorrection.findUniqueOrThrow({ where: { id: submitted.row.id } }),
    ).toMatchObject({ status: 'SUBMITTED', decidedAt: null });
    expect(await prisma.notification.count()).toBe(2);
    expect(await prisma.auditEvent.count()).toBe(2);
    expect(await prisma.outboxEvent.count()).toBe(2);
  });

  it('allows only one concurrent decision and one active request', async () => {
    const view = await adminView();
    const base = {
      fields: ['bio'],
      expectedRevision: view.revision,
      reasonCode: 'INCOMPLETE_PROFILE',
      providerMessage: 'Correct the biography.',
    };
    const creations = await Promise.all(
      ['one', 'two'].map((suffix) =>
        request(http)
          .post(adminBase)
          .send({ ...base, idempotencyKey: `concurrent-request-${suffix}` }),
      ),
    );
    expect(creations.map((item) => item.status).sort()).toEqual([200, 409]);
    expect(await prisma.providerProfileCorrection.count()).toBe(1);
    const row = creations.find((item) => item.status === 200)!.body.view
      .requests[0] as ProviderProfileCorrection;
    asProvider();
    const submitted = await request(http)
      .post(`${providerBase}/${row.id}/submit`)
      .send({
        expectedRevision: row.revision,
        idempotencyKey: 'concurrent-submit',
        values: { bio: 'Proposed' },
      })
      .expect(200);
    asAdmin();
    const responses = await Promise.all(
      (['APPROVED', 'REJECTED'] as const).map((action) =>
        request(http)
          .post(`${adminBase}/${row.id}/decide`)
          .send(decision(submitted.body.view.requests[0], action)),
      ),
    );
    expect(responses.map((item) => item.status).sort()).toEqual([200, 409]);
    const saved = await prisma.providerProfileCorrection.findUniqueOrThrow({
      where: { id: row.id },
    });
    const profile = await prisma.providerProfile.findUniqueOrThrow({ where: { id: profileId } });
    expect(profile.bio).toBe(saved.status === 'APPROVED' ? 'Proposed' : 'Original biography');
    expect(await prisma.notification.count()).toBe(3);
    expect(await prisma.auditEvent.count()).toBe(3);
  });
});
