import { TechnicalAuthService } from './technical-auth.service';

function fixture(roles = ['technical'], primaryAdminId?: string) {
  const user = {
    id: 'technical-user',
    email: 'technical@example.test',
    isActive: true,
    status: 'ACTIVE',
    deletedAt: null,
    lockedUntil: null,
    mfaEnabled: false,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
    },
    userRole: {
      findFirst: jest.fn().mockResolvedValue({ roleId: 'admin' }),
      findMany: jest
        .fn()
        .mockResolvedValue(roles.map((name) => ({ role: { name, deletedAt: null } }))),
    },
  };
  const sessions = {
    createForLogin: jest.fn().mockResolvedValue({ session: {}, access: {}, refresh: {} }),
  };
  const audit = { record: jest.fn() };
  let committed = false;
  const transactions = {
    run: jest.fn(async (fn: (value: typeof tx) => Promise<unknown>) => {
      const result = await fn(tx);
      committed = true;
      return result;
    }),
  };
  const service = new TechnicalAuthService(
    { client: tx } as never,
    transactions as never,
    sessions as never,
    audit as never,
    { get: (key: string) => (key === 'PRIMARY_ADMIN_USER_ID' ? primaryAdminId : 0) } as never,
    {} as never,
  );
  const context = {
    device: { ipAddress: '127.0.0.1', userAgent: 'synthetic-test', clientKind: 'WEB' as const },
    requestId: 'request-1',
  };
  return {
    service,
    tx,
    user,
    sessions,
    audit,
    context,
    committed: () => committed,
  };
}

describe('technical account administration', () => {
  it.each([undefined, 'other-admin', 'admin'])(
    'denies provisioning and account modification without a live, verified primary (configured ID %s)',
    async (configured) => {
      const f = fixture(['technical'], configured);
      await expect(
        f.service.createAccount(
          { email: 'new@example.test', firstName: 'New', lastName: 'Staff' },
          'admin',
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        f.service.updateAccount(f.user.id, { active: false }, 'admin'),
      ).rejects.toMatchObject({ status: 403 });
      expect(f.tx.user.findUnique).not.toHaveBeenCalled();
      expect(f.tx.user.update).not.toHaveBeenCalled();
      expect(f.audit.record).not.toHaveBeenCalled();
      expect(f.committed()).toBe(false);
    },
  );
});
