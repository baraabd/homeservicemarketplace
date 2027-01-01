import type { PrismaTx } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { OwnerPasskeysService } from './owner-passkeys.service';
import { bindDecision, type OwnerRequest, REGISTER_ACTION, relyingParty } from './passkey-context';

const site = 'https://owner.example.test';
const actor = 'synthetic-owner';
const team = 'POST /v1/admin/team/invite';
function runtime(frontend = site) {
  const values = {
    FRONTEND_URL: frontend,
    PRIMARY_ADMIN_USER_ID: actor,
    JWT_ACCESS_SECRET: 'synthetic-test-secret',
  };
  return {
    isProduction: true,
    get: (key: keyof typeof values) => values[key],
  } as unknown as AppConfigService;
}
function request(headers: Record<string, string | undefined> = {}) {
  const fields: Record<string, string | undefined> = { origin: site, ...headers };
  return {
    user: { id: actor, sessionId: 'session', clientKind: 'WEB', jti: 'session-jti' },
    authTransport: 'cookie',
    method: 'POST',
    originalUrl: '/v1/admin/team/invite',
    header: (name: string) => fields[name],
    body: { roles: ['accountant'] },
  } as unknown as OwnerRequest;
}
function fixture(session: { parentJti: string | null; createdAt: Date } | null) {
  const log = jest.fn();
  const tx = {
    $queryRaw: jest.fn(),
    user: { findFirst: async () => ({ id: actor }) },
    session: { findFirst: async () => session },
    ownerPasskey: { findMany: async () => [] },
    auditEvent: { create: log },
  };
  const db = {
    client: {
      $transaction: async (work: (t: PrismaTx) => unknown) => work(tx as unknown as PrismaTx),
    },
  } as unknown as PrismaService;
  return { service: new OwnerPasskeysService(db, runtime()), log };
}

describe('Owner decision security in hardened environments', () => {
  it('only accepts the exact configured relying party and web cookie transport', () => {
    expect(relyingParty(runtime(), request())).toEqual({
      origin: site,
      rpID: 'owner.example.test',
    });
    for (const origin of [
      undefined,
      'null',
      site + ':444',
      'https://localhost',
      'https://api.example.test',
    ]) {
      expect(() => relyingParty(runtime(), request({ origin }))).toThrow();
    }
    const mobile = request();
    mobile.user.clientKind = 'MOBILE';
    expect(() => relyingParty(runtime(), mobile)).toThrow();
    const bearer = request();
    bearer.authTransport = 'header';
    expect(() => relyingParty(runtime(), bearer)).toThrow();
    expect(() =>
      relyingParty(runtime('http://localhost'), request({ origin: 'http://localhost' })),
    ).toThrow();
  });

  it('binds method, handler, URL, query, payload, receipt and idempotency information', () => {
    const original = bindDecision(request(), team, runtime());
    expect(bindDecision(request(), team, runtime())).toBe(original);
    for (const header of [
      'idempotency-key',
      'if-match',
      'x-receipt-inspection-id',
      'content-type',
    ]) {
      expect(bindDecision(request({ [header]: 'changed' }), team, runtime())).not.toBe(original);
    }
    for (const patch of [
      { method: 'PATCH' },
      { originalUrl: '/v1/admin/team/invite?item=2' },
      { body: { roles: ['finance_manager'] } },
    ]) {
      expect(bindDecision(Object.assign(request(), patch), team, runtime())).not.toBe(original);
    }
    expect(bindDecision(request(), REGISTER_ACTION, runtime())).not.toBe(original);
  });

  it('requires enrollment before the first sensitive decision, even right after OTP', async () => {
    const { service, log } = fixture({ parentJti: null, createdAt: new Date() });
    const req = request();
    await expect(service.authorize(req, team)).rejects.toMatchObject({
      code: 'OWNER_PASSKEY_SETUP_REQUIRED',
      status: 403,
    });
    expect(log).toHaveBeenCalledWith({
      data: {
        userId: actor,
        type: 'OWNER_PASSKEY_DENIED',
        metadata: { reason: 'OWNER_PASSKEY_SETUP_REQUIRED' },
      },
    });
    await expect(service.authorize(req, REGISTER_ACTION)).resolves.toBeUndefined();
  });

  it.each([
    { parentJti: 'rotated', createdAt: new Date() },
    { parentJti: null, createdAt: new Date(Date.now() - 601_000) },
  ])('does not bootstrap from a rotated or old session', async (session) => {
    const { service } = fixture(session);
    await expect(service.authorize(request(), REGISTER_ACTION)).rejects.toMatchObject({
      code: 'OWNER_PASSKEY_REAUTH_REQUIRED',
    });
  });

  it('fails closed on a revoked session or an unexpected first-key proof', async () => {
    await expect(fixture(null).service.authorize(request(), REGISTER_ACTION)).rejects.toMatchObject(
      { code: 'OWNER_PASSKEY_INVALID' },
    );
    const { service } = fixture({ parentJti: null, createdAt: new Date() });
    await expect(
      service.authorize(request({ 'x-owner-approval': 'wrong' }), REGISTER_ACTION),
    ).rejects.toMatchObject({ code: 'OWNER_PASSKEY_INVALID' });
  });
});
