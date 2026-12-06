import type { MoneyAccessResponse } from '@homeservicemarketplace/contracts';

import {
  R24_PERMISSIONS,
  r24MoneyHttpFixture,
  type R24HttpSession,
  type R24MoneyHttpFixture,
} from '../support/r24-money-http.fixture';

const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const ACCESS = '/v1/money/access';
const HISTORY = '/v1/money/history/records?kind=PAYMENT&limit=20';

dbDescribe('Money access read model — real HTTP, sessions, permissions and PostgreSQL', () => {
  let fixture: R24MoneyHttpFixture;
  let owner: R24HttpSession;
  let ungranted: R24HttpSession;
  let admin: R24HttpSession;
  let seeker: R24HttpSession;

  beforeAll(async () => {
    fixture = await r24MoneyHttpFixture({ isolateRateLimits: true });
    owner = await fixture.login('owner');
    ungranted = await fixture.login('noPermission');
    admin = await fixture.login('reviewer');
    seeker = await fixture.login('seeker');
  }, 120_000);

  afterAll(async () => {
    await fixture?.dispose();
  });

  it('requires an authenticated session and exposes the registered review route', async () => {
    for (const route of [ACCESS, '/v1/me/provider/work-area-change']) {
      const response = await fixture.session().request(route);
      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    }
  });

  it('describes an ungranted provider without making grants or fetching protected records', async () => {
    const before = await fixture.prisma.rolePermission.count();
    const response = await ungranted.request<MoneyAccessResponse>(ACCESS);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ canReadSelf: false, canPurchaseSelf: false });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await fixture.prisma.rolePermission.count()).toBe(before);
    expect((await ungranted.request('/v1/money/my-plan')).status).toBe(403);
    expect((await ungranted.request(HISTORY)).status).toBe(403);
  });

  it('matches the protected read endpoints for an explicitly granted provider', async () => {
    const response = await owner.request<MoneyAccessResponse>(ACCESS);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ canReadSelf: true, canPurchaseSelf: true });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    for (const route of ['/v1/money/plans?limit=20', '/v1/money/my-plan', HISTORY]) {
      expect((await owner.request(route)).status).toBe(200);
    }
  });

  it('keeps reading separate from purchasing and reflects purchase revocation immediately', async () => {
    await fixture.revoke('owner', R24_PERMISSIONS.purchase);
    try {
      expect((await owner.request<MoneyAccessResponse>(ACCESS)).body).toEqual({
        canReadSelf: true,
        canPurchaseSelf: false,
      });
      expect((await owner.request('/v1/money/my-plan')).status).toBe(200);
      expect((await owner.request('/v1/money/quotes', { method: 'POST', body: {} })).status).toBe(
        403,
      );
    } finally {
      await fixture.grant('owner', R24_PERMISSIONS.purchase);
    }
    expect((await owner.request<MoneyAccessResponse>(ACCESS)).body.canPurchaseSelf).toBe(true);
  });

  it('observes read revocation and regrant using the same authenticated session', async () => {
    await fixture.revoke('owner', R24_PERMISSIONS.read);
    try {
      expect((await owner.request<MoneyAccessResponse>(ACCESS)).body).toEqual({
        canReadSelf: false,
        canPurchaseSelf: true,
      });
      expect((await owner.request(HISTORY)).status).toBe(403);
    } finally {
      await fixture.grant('owner', R24_PERMISSIONS.read);
    }
    expect((await owner.request<MoneyAccessResponse>(ACCESS)).body.canReadSelf).toBe(true);
    expect((await owner.request(HISTORY)).status).toBe(200);
  });

  it('does not turn administrator status or a provider profile into money authority', async () => {
    await fixture.prisma.providerProfile.create({
      data: {
        userId: fixture.actors.reviewer.userId,
        displayName: 'Administrator with a provider profile',
        initials: 'AP',
        status: 'ACTIVE',
      },
    });
    await fixture.grant('reviewer', R24_PERMISSIONS.read);
    await fixture.grant('seeker', R24_PERMISSIONS.read);
    try {
      for (const session of [admin, seeker]) {
        const response = await session.request<MoneyAccessResponse>(ACCESS);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ canReadSelf: false, canPurchaseSelf: false });
        expect((await session.request(HISTORY)).status).toBe(403);
      }
    } finally {
      await fixture.revoke('reviewer', R24_PERMISSIONS.read);
      await fixture.revoke('seeker', R24_PERMISSIONS.read);
    }
  });

  it('does not retain grants through stale token claims after role membership is removed', async () => {
    const userId = fixture.actors.owner.userId;
    const roleId = fixture.actors.owner.permissionRoleId;
    await fixture.prisma.userRole.delete({ where: { userId_roleId: { userId, roleId } } });
    try {
      expect((await owner.request<MoneyAccessResponse>(ACCESS)).body).toEqual({
        canReadSelf: false,
        canPurchaseSelf: false,
      });
      expect((await owner.request(HISTORY)).status).toBe(403);
    } finally {
      await fixture.prisma.userRole.create({ data: { userId, roleId } });
    }
    expect((await owner.request<MoneyAccessResponse>(ACCESS)).body).toEqual({
      canReadSelf: true,
      canPurchaseSelf: true,
    });
  });
});
