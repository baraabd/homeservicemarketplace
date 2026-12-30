import { disputeHttpApp, httpSession } from '../support/dispute-http-app';

const gated = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;

gated('Account deletion with real OTP, CSRF, PostgreSQL and Redis', () => {
  jest.setTimeout(240_000);
  it('protects active work, retires both profiles after completion, and preserves booking history', async () => {
    const h = await disputeHttpApp();
    try {
      const { users, db } = h.fixture;
      const provider = await httpSession(h).login(users.provider);
      const peer = await httpSession(h).login(users.provider);
      const customer = await httpSession(h).login(users.seeker);
      const path = '/v1/me/account';
      const body = { expectedUserId: users.provider, confirmation: 'حذف' };
      const request = { method: 'DELETE', body };
      const billing = await db.storeMembership.create({
        data: { mode: 'SANDBOX', provider: { connect: { userId: users.provider } } },
      });
      const bookingId = await h.fixture.booking();
      expect((await provider.request(path, { ...request, csrf: false })).status).toBe(403);
      expect((await provider.request(path, request)).status).toBe(409);
      expect((await peer.request('/v1/auth/me')).status).toBe(200);
      await db.booking.update({ where: { id: bookingId }, data: { status: 'COMPLETED' } });

      const application = await db.adminAccessRequest.create({
        data: { userId: users.provider, justification: 'Synthetic application' },
      });
      const result = await provider.request(path, request);
      expect(result.status).toBe(204);
      expect(result.headers.getSetCookie()).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^hsm_at=;/),
          expect.stringMatching(/^hsm_rt=;/),
          expect.stringMatching(/^hsm_csrf=;/),
        ]),
      );
      expect((await peer.request('/v1/auth/me')).status).toBe(401);
      expect(
        await db.adminAccessRequest.findUniqueOrThrow({ where: { id: application.id } }),
      ).toMatchObject({ status: 'CANCELLED', justification: null });
      const profile = await db.providerProfile.findUniqueOrThrow({
        where: { userId: users.provider },
      });
      expect(await db.storeMembership.findUnique({ where: { id: billing.id } })).toBeNull();
      expect(profile).toMatchObject({
        deletedAt: expect.any(Date),
        availability: 'OFFLINE',
        avatarUrl: null,
      });

      expect(
        (
          await customer.request(path, {
            ...request,
            body: { expectedUserId: users.seeker, confirmation: 'DELETE' },
          })
        ).status,
      ).toBe(204);
      for (const id of [users.provider, users.seeker]) {
        const account = await db.user.findUniqueOrThrow({ where: { id } });
        expect(account).toMatchObject({
          status: 'DELETED',
          isActive: false,
          deletedAt: expect.any(Date),
          passwordHash: null,
          phoneNumber: null,
          email: expect.stringMatching(/@deleted\.invalid$/),
        });
        expect(await db.session.count({ where: { userId: id, revokedAt: null } })).toBe(0);
        expect(await db.verificationToken.count({ where: { userId: id } })).toBe(0);
      }
      expect(await db.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
        status: 'COMPLETED',
      });
    } finally {
      await h.fixture.db.adminAccessRequest.deleteMany({
        where: { userId: h.fixture.users.provider },
      });
      await h.dispose();
    }
  });
});
