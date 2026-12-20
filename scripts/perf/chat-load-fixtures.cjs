'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const api = createRequire(require.resolve('../../apps/api/package.json'));

async function seed(db, { ports, scale, initialMessage }) {
  const { initAccessReferences } = api('@homeservicemarketplace/database');
  const { JwtService } = api('@nestjs/jwt');
  const { TokenService } = api('./dist/modules/iam/authentication/services/token.service');
  const config = {
    JWT_ISSUER: process.env.JWT_ISSUER ?? 'hsm-api',
    JWT_AUDIENCE: process.env.JWT_AUDIENCE ?? 'hsm-clients',
    JWT_ACCESS_TTL_SECONDS: Number(process.env.JWT_ACCESS_TTL_SECONDS ?? 600),
    JWT_REFRESH_TTL_DAYS: Number(process.env.JWT_REFRESH_TTL_DAYS ?? 30),
  };
  const tokens = new TokenService(new JwtService({ secret: process.env.JWT_ACCESS_SECRET }), {
    get: (name) => config[name],
  });
  assert.equal(await db.user.count(), 0, 'Use a fresh chat test database');
  await initAccessReferences(db, { apply: true });
  const roles = new Map((await db.role.findMany()).map(({ name, id }) => [name, id]));

  const run = randomBytes(6).toString('hex');
  const actors = Array.from({ length: 66 * scale }, (_, i) => ({
    id: run + 'u' + i,
    port: ports[i % ports.length],
    address: '127.12.' + Math.floor(i / 250) + '.' + (1 + (i % 250)),
    role: i < 36 * scale ? 'customer' : 'provider',
    rooms: [],
    joined: 0,
  }));
  const seekers = actors.slice(0, 36 * scale);
  const providers = actors.slice(seekers.length);
  const rooms = Array.from({ length: 50 * scale }, (_, i) => {
    const customer = seekers[i % seekers.length];
    const provider = providers[(i + 1) % providers.length];
    const id = run + 'c' + i;
    provider.rooms.push(id);
    customer.rooms.push(id);
    return {
      id,
      customer,
      provider,
      requestId: id + 'r',
      bidId: id + 'b',
      bookingId: id + 'j',
      providerId: provider.id + 'p',
    };
  });

  await db.user.createMany({
    data: actors.map(({ id }) => ({
      id,
      email: id + '@load.test.invalid',
      firstName: 'اختبار',
      lastName: 'محادثة',
      status: 'ACTIVE',
      isActive: true,
    })),
  });
  await db.userRole.createMany({
    data: actors.map((a) => ({ userId: a.id, roleId: roles.get(a.role) })),
  });
  await db.providerProfile.createMany({
    data: providers.map(({ id }) => ({
      id: id + 'p',
      userId: id,
      displayName: 'مهني اختبار',
      initials: 'مت',
      status: 'ACTIVE',
      onboardingState: 'ACCEPTED',
      standingState: 'GOOD',
      verificationState: 'VERIFIED',
      serviceAreaCountryCode: 'SY',
    })),
  });
  await db.serviceRequest.createMany({
    data: rooms.map(({ customer, requestId }) => ({
      id: requestId,
      seekerUserId: customer.id,
      scheduleType: 'ASAP',
      addressSnapshot: {},
      status: 'IN_PROGRESS',
    })),
  });
  await db.bid.createMany({
    data: rooms.map(({ bidId, requestId, providerId }) => ({
      id: bidId,
      requestId,
      providerId,
      amount: 100,
      currency: 'SAR',
      amountScale: 2,
      pricingType: 'FIXED',
      status: 'ACCEPTED',
    })),
  });
  await db.booking.createMany({
    data: rooms.map(({ bookingId, bidId, customer, requestId, providerId }) => ({
      id: bookingId,
      bidId,
      requestId,
      providerId,
      seekerUserId: customer.id,
      priceAmount: 100,
      currency: 'SAR',
      amountScale: 2,
      status: 'IN_PROGRESS',
    })),
  });
  await db.conversation.createMany({
    data: rooms.map(({ id, requestId, bookingId }) => ({ id, requestId, bookingId })),
  });
  await db.conversationParticipant.createMany({
    data: rooms.flatMap(({ id, customer, provider, providerId }) => [
      { conversationId: id, userId: customer.id, role: 'SEEKER' },
      { conversationId: id, userId: provider.id, providerProfileId: providerId, role: 'PROVIDER' },
    ]),
  });
  if (initialMessage) {
    await db.message.createMany({
      data: rooms.map(({ id, customer }) => ({
        conversationId: id,
        senderRole: 'SEEKER',
        senderUserId: customer.id,
        body: 'هل يمكن تحديد موعد الزيارة؟',
      })),
    });
  }
  // Match a mobile sign-in's signed JTI and hashed opaque refresh token. Every
  // rotation after setup goes through the actual API and every handshake hits DB.
  await db.session.createMany({
    data: actors.map((a) => {
      const id = a.id + 's';
      const access = tokens.signAccessToken({ userId: a.id, sessionId: id, roles: [a.role] });
      const refresh = tokens.mintRefreshToken();
      a.token = access.token;
      a.refresh = refresh.raw;
      return {
        id,
        userId: a.id,
        familyId: id,
        currentJti: access.jti,
        tokenHash: refresh.hash,
        ipAddress: a.address,
        userAgent: 'Chat load test',
        clientKind: 'MOBILE',
        expiresAt: refresh.expiresAt,
      };
    }),
  });
  return { actors, rooms, ttlSeconds: config.JWT_ACCESS_TTL_SECONDS };
}

module.exports = { seed };
