import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { TechnicalStaffGuard } from './technical-staff.guard';

describe('fresh technical staff authorization', () => {
  const context = (roles: string[]) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'user', roles } }) }),
    }) as unknown as ExecutionContext;
  it('denies a stale admin/technical token after its current membership disappears', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const guard = new TechnicalStaffGuard({ client: { user: { findFirst } } } as never);
    await expect(guard.canActivate(context(['technical']))).rejects.toThrow(ForbiddenException);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'user',
      isActive: true,
      status: 'ACTIVE',
      deletedAt: null,
    });
  });
  it('uses the current membership read and allows a current responder', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'user' });
    const guard = new TechnicalStaffGuard({ client: { user: { findFirst } } } as never);
    await expect(guard.canActivate(context(['technical']))).resolves.toBe(true);
  });
});
