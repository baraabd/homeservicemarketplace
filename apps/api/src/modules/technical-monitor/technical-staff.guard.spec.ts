import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { TechnicalStaffGuard } from './technical-staff.guard';

describe('fresh technical staff authorization', () => {
  const context = (roles: string[]) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'user', roles } }) }),
    }) as unknown as ExecutionContext;
  it.each([['admin'], ['technical'], ['admin', 'technical']])(
    'denies claims %j when active technical membership is absent',
    async (...roles) => {
      const findFirst = jest.fn().mockResolvedValue(null);
      const guard = new TechnicalStaffGuard({ client: { user: { findFirst } } } as never);
      await expect(guard.canActivate(context(roles))).rejects.toThrow(ForbiddenException);
      expect(findFirst.mock.calls[0][0].where).toMatchObject({
        id: 'user',
        isActive: true,
        status: 'ACTIVE',
        deletedAt: null,
        userRoles: { some: { role: { name: 'technical', deletedAt: null } } },
      });
    },
  );
  it.each([['technical'], ['admin', 'technical']])(
    'allows claims %j when the current technical membership is active',
    async (...roles) => {
      const findFirst = jest.fn().mockResolvedValue({ id: 'user' });
      const guard = new TechnicalStaffGuard({ client: { user: { findFirst } } } as never);
      await expect(guard.canActivate(context(roles))).resolves.toBe(true);
    },
  );
  it('fails closed if the fresh membership lookup fails', async () => {
    const findFirst = jest.fn().mockRejectedValue(new Error('database unavailable'));
    const guard = new TechnicalStaffGuard({ client: { user: { findFirst } } } as never);
    await expect(guard.canActivate(context(['admin', 'technical']))).rejects.toThrow();
  });
});
