import {
  CURRENT_LEGAL_DOCUMENTS,
  type AdminUserMutationResponse,
  type OtpChallengeResponse,
} from '@homeservicemarketplace/contracts';
import type { Prisma } from '@homeservicemarketplace/database';
import { OtpDeliveryService } from '../../src/infrastructure/auth-channel/otp-delivery.service';
import { MARKETPLACE_EVENT } from '../../src/modules/notifications/marketplace/events';
import { disputeHttpApp, httpSession, type DisputeHttpApp } from '../support/dispute-http-app';

// Real AppModule, authentication/permissions/CSRF guards, PostgreSQL, Redis,
// password hashing and encrypted durable OTP delivery. Only the external
// WhatsApp sender is captured. Admin access never substitutes for OTP proof.
const enabled = process.env.RUN_DB_INTEGRATION === '1';
(enabled ? describe : describe.skip)(
  'Admin restoration preserves pending phone registration',
  () => {
    jest.setTimeout(240_000);
    let h: DisputeHttpApp | undefined;
    let admin: ReturnType<typeof httpSession>;
    let previousPolicy: { value: Prisma.JsonValue; updatedBy: string | null } | null = null;
    let policyCaptured = false;
    let dispatch: jest.SpyInstance<ReturnType<OtpDeliveryService['dispatch']>> | undefined;
    const phones = { patch: '+12025550121', legacy: '+12025550122' };
    const ownedPhones = new Set<string>();
    const sent = new Map<string, string[]>();

    beforeAll(async () => {
      const database = new URL(process.env.DATABASE_URL ?? 'postgresql://missing/missing');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname))
        throw new Error('Admin restoration acceptance requires disposable local PostgreSQL.');
      h = await disputeHttpApp({
        emailAuthentication: false,
        // The shared integration database receives other synthetic registrations
        // on the same loopback IP; keep production limits unchanged.
        env: { AUTH_REGISTER_THROTTLE_LIMIT: '40' },
        whatsapp: {
          isConfigured: () => true,
          sendCode: async (destination, code) => {
            if (!ownedPhones.has(destination))
              throw new Error('Unexpected recipient outside admin restoration fixtures');
            sent.set(destination, [...(sent.get(destination) ?? []), code]);
            return { provider: 'greenapi', messageId: `synthetic-restoration-${sent.size}` };
          },
        },
      });
      const { db } = h.fixture;
      previousPolicy = await db.platformSetting.findUnique({
        where: { key: 'auth.otpChannel' },
        select: { value: true, updatedBy: true },
      });
      policyCaptured = true;
      await selectPolicy('email');
      admin = await httpSession(h).login(h.fixture.users.reviewer);
      await selectPolicy('whatsapp');
      // Observe, without replacing, the real fire-and-forget dispatch promises.
      dispatch = jest.spyOn(h.app.get(OtpDeliveryService), 'dispatch');
    });

    afterAll(async () => {
      if (!h) return;
      try {
        await drainDispatches();
        dispatch?.mockRestore();
        const db = h.fixture.db;
        const created = await db.user.findMany({
          where: { phoneNumber: { in: [...ownedPhones] } },
          select: { id: true },
        });
        const ids = created.map((user) => user.id);
        // The applicant IDs are allocated by registration, outside the shared
        // fixture. Their deferred welcome events have no cascading user FK.
        await db.outboxEvent.deleteMany({
          where: { eventType: MARKETPLACE_EVENT, aggregateType: 'User', aggregateId: { in: ids } },
        });
        await db.emailDelivery.deleteMany({ where: { userId: { in: ids } } });
        await db.auditEvent.deleteMany({ where: { userId: { in: ids } } });
        await db.user.deleteMany({ where: { id: { in: ids } } });
        if (policyCaptured) {
          if (previousPolicy)
            await db.platformSetting.upsert({
              where: { key: 'auth.otpChannel' },
              create: {
                key: 'auth.otpChannel',
                ...previousPolicy,
                value: previousPolicy.value as Prisma.InputJsonValue,
              },
              update: { ...previousPolicy, value: previousPolicy.value as Prisma.InputJsonValue },
            });
          else await db.platformSetting.deleteMany({ where: { key: 'auth.otpChannel' } });
        }
      } finally {
        await h.dispose();
      }
    });

    async function selectPolicy(channel: 'email' | 'whatsapp') {
      await h!.fixture.db.platformSetting.upsert({
        where: { key: 'auth.otpChannel' },
        create: { key: 'auth.otpChannel', value: channel },
        update: { value: channel },
      });
    }

    async function drainDispatches() {
      await Promise.all(
        dispatch?.mock.results
          .filter((result) => result.type === 'return')
          .map((result) => result.value) ?? [],
      );
    }

    it.each(['patch', 'legacy'] as const)(
      '%s restores access after OTP expiry and completes registration only with fresh phone proof',
      async (path) => {
        const { db } = h!.fixture;
        const phone = phones[path];
        expect(await db.user.count({ where: { phoneNumber: phone } })).toBe(0);
        ownedPhones.add(phone);
        const applicant = httpSession(h!);
        const input = {
          phoneNumber: phone,
          password: h!.fixture.password,
          firstName: 'Synthetic',
          lastName: 'Admin restoration',
          legalAcceptance: {
            termsVersion: CURRENT_LEGAL_DOCUMENTS.TERMS_OF_SERVICE.version,
            privacyVersion: CURRENT_LEGAL_DOCUMENTS.PRIVACY_NOTICE.version,
            locale: 'en',
          },
        };
        const initial = await applicant.request<OtpChallengeResponse>('/v1/auth/register', {
          method: 'POST',
          body: input,
        });
        expect(initial.status).toBe(202);
        await drainDispatches();
        expect(sent.get(phone)).toHaveLength(1);
        const oldCode = sent.get(phone)![0];
        const original = await db.user.findUniqueOrThrow({ where: { phoneNumber: phone } });
        expect(original).toMatchObject({
          status: 'PENDING_VERIFICATION',
          isActive: true,
          phoneVerifiedAt: null,
          emailVerifiedAt: null,
        });
        const roles = await db.userRole.findMany({ where: { userId: original.id } });
        const legal = await db.userLegalAcceptance.findMany({ where: { userId: original.id } });
        await db.verificationToken.update({
          where: { challengeId: initial.body.challengeId },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
        const restore = () =>
          admin.request<AdminUserMutationResponse>(
            `/v1/admin/users/${original.id}/${path === 'patch' ? 'status' : 'restore'}`,
            path === 'patch' ? { method: 'PATCH', body: { status: 'ACTIVE' } } : { method: 'POST' },
          );

        // The former Activate action also targeted already-enabled pending users.
        // Both this no-op and a real suspended-account restoration must retain
        // registration recovery, without marking either contact verified.
        for (const suspended of [false, true]) {
          if (suspended) {
            const result = await admin.request(`/v1/admin/users/${original.id}/status`, {
              method: 'PATCH',
              body: { status: 'SUSPENDED' },
            });
            expect(result.status).toBe(200);
          }
          const restored = await restore();
          expect(restored.status).toBe(200);
          expect(restored.body.user).toMatchObject({
            status: 'PENDING_VERIFICATION',
            isActive: true,
            phoneVerifiedAt: null,
            emailVerifiedAt: null,
          });
        }
        const audits = await db.auditEvent.findMany({
          where: {
            userId: h!.fixture.users.reviewer,
            type: 'ADMIN_USER_RESTORED',
            metadata: { path: ['targetUserId'], equals: original.id },
          },
        });
        expect(audits).toHaveLength(2);
        for (const row of audits)
          expect(row.metadata).toMatchObject({ targetStatus: 'PENDING_VERIFICATION' });
        expect(await db.session.count({ where: { userId: original.id } })).toBe(0);
        expect((await applicant.request('/v1/auth/me')).status).toBe(401);

        const recovered = await applicant.request<OtpChallengeResponse>('/v1/auth/register', {
          method: 'POST',
          body: input,
        });
        expect(recovered.status).toBe(202);
        expect(recovered.body.challengeId).not.toBe(initial.body.challengeId);
        await drainDispatches();
        expect(sent.get(phone)).toHaveLength(2);
        expect(await db.user.count({ where: { phoneNumber: phone } })).toBe(1);
        expect(await db.user.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
          status: 'PENDING_VERIFICATION',
          isActive: true,
          phoneVerifiedAt: null,
          emailVerifiedAt: null,
          passwordHash: original.passwordHash,
          firstName: original.firstName,
          lastName: original.lastName,
        });
        expect(await db.userRole.findMany({ where: { userId: original.id } })).toEqual(roles);
        expect(await db.userLegalAcceptance.findMany({ where: { userId: original.id } })).toEqual(
          legal,
        );
        expect(
          await db.emailDelivery.count({ where: { userId: original.id, status: 'ACCEPTED' } }),
        ).toBe(2);
        const expired = await applicant.request('/v1/auth/verify-otp', {
          method: 'POST',
          body: { challengeId: initial.body.challengeId, code: oldCode },
        });
        expect(expired.status).toBe(400);
        expect(await db.session.count({ where: { userId: original.id } })).toBe(0);
        const verified = await applicant.request('/v1/auth/verify-otp', {
          method: 'POST',
          body: { challengeId: recovered.body.challengeId, code: sent.get(phone)!.at(-1) },
        });
        expect(verified.status).toBe(200);
        const me = await applicant.request('/v1/auth/me');
        expect(me.status).toBe(200);
        expect(me.body).toMatchObject({ id: original.id, status: 'ACTIVE', roles: ['customer'] });
        expect(await db.user.findUniqueOrThrow({ where: { id: original.id } })).toMatchObject({
          status: 'ACTIVE',
          phoneVerifiedAt: expect.any(Date),
          emailVerifiedAt: null,
        });
        expect(await db.session.count({ where: { userId: original.id } })).toBe(1);
      },
    );
  },
);
