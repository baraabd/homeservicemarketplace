import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MONEY_API_CAPABILITIES } from '@homeservicemarketplace/contracts';

import type { AuthenticatedUser } from '../../authentication/types/authenticated-user';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import type { PermissionResolverService } from '../services/permission-resolver.service';
import { PermissionsGuard } from './permissions.guard';

function ctxWith(user?: AuthenticatedUser): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

function reflectorWith(required?: string[]): Reflector {
  const r = new Reflector();
  jest
    .spyOn(r, 'getAllAndOverride')
    .mockImplementation(((metadataKey: unknown) =>
      metadataKey === PERMISSIONS_KEY ? required : undefined) as never);
  return r;
}

function resolverReturning(granted: string[]): PermissionResolverService {
  return {
    resolveForRoles: jest.fn().mockResolvedValue(new Set(granted)),
    resolveFreshForUser: jest.fn().mockResolvedValue(new Set(granted)),
  } as unknown as PermissionResolverService;
}

describe('PermissionsGuard', () => {
  it('allows routes with no @Permissions metadata without querying the resolver', async () => {
    const resolver = resolverReturning([]);
    const g = new PermissionsGuard(reflectorWith(undefined), resolver);
    await expect(
      g.canActivate(ctxWith({ id: 'u', sessionId: 's', jti: 'j', roles: [] })),
    ).resolves.toBe(true);
    expect(resolver.resolveForRoles).not.toHaveBeenCalled();
  });

  it('rejects when the user is not present', async () => {
    const g = new PermissionsGuard(reflectorWith(['user:read:any']), resolverReturning([]));
    await expect(g.canActivate(ctxWith(undefined))).rejects.toThrow(ForbiddenException);
  });

  it('rejects when even one required permission is missing', async () => {
    const g = new PermissionsGuard(
      reflectorWith(['user:read:any', 'user:write:any']),
      resolverReturning(['user:read:any']),
    );
    await expect(
      g.canActivate(ctxWith({ id: 'u', sessionId: 's', jti: 'j', roles: ['admin'] })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows when the resolved set contains every required permission', async () => {
    const g = new PermissionsGuard(
      reflectorWith(['user:read:any', 'user:write:any']),
      resolverReturning(['user:read:any', 'user:write:any', 'role:read']),
    );
    await expect(
      g.canActivate(ctxWith({ id: 'u', sessionId: 's', jti: 'j', roles: ['admin'] })),
    ).resolves.toBe(true);
  });

  it.each([
    'verification:decide',
    'verification:policy:manage',
    'verification:evidence:view',
    'portfolio:review',
    'support:read',
    'support:respond',
    'user:read:any',
    'user:write:any',
    'role:write',
    'reviews:read',
    'reviews:moderate',
    'new-domain:read',
    // K06: the grant that mints administrators.
    'admin:access:grant',
    ...MONEY_API_CAPABILITIES,
  ])('denies revoked %s even when the token and cached role still grant it', async (permission) => {
    const resolver = resolverReturning([permission]);
    jest.spyOn(resolver, 'resolveFreshForUser').mockResolvedValue(new Set());
    const guard = new PermissionsGuard(reflectorWith([permission]), resolver);
    await expect(
      guard.canActivate(ctxWith({ id: 'revoked', sessionId: 's', jti: 'j', roles: ['admin'] })),
    ).rejects.toThrow(ForbiddenException);
    expect(resolver.resolveFreshForUser).toHaveBeenCalledWith('revoked');
    expect(resolver.resolveForRoles).not.toHaveBeenCalled();
  });

  it('uses one live lookup per decision across revocation and re-grant', async () => {
    const resolver = resolverReturning(['reviews:read', 'reviews:moderate']);
    const fresh = jest.spyOn(resolver, 'resolveFreshForUser');
    const guard = new PermissionsGuard(
      reflectorWith(['reviews:read', 'reviews:moderate']),
      resolver,
    );
    const ctx = ctxWith({ id: 'actor', sessionId: 's', jti: 'j', roles: ['admin'] });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    fresh.mockResolvedValueOnce(new Set(['reviews:read']));
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(fresh).toHaveBeenCalledTimes(3);
    expect(resolver.resolveForRoles).not.toHaveBeenCalled();
  });

  it.each(MONEY_API_CAPABILITIES)(
    'observes regranted %s even when a role cache still denies it',
    async (permission) => {
      const resolver = resolverReturning([]);
      jest.spyOn(resolver, 'resolveFreshForUser').mockResolvedValue(new Set([permission]));
      const guard = new PermissionsGuard(reflectorWith([permission]), resolver);
      await expect(
        guard.canActivate(ctxWith({ id: 'regranted', sessionId: 's', jti: 'j', roles: ['admin'] })),
      ).resolves.toBe(true);
      expect(resolver.resolveFreshForUser).toHaveBeenCalledWith('regranted');
      expect(resolver.resolveForRoles).not.toHaveBeenCalled();
    },
  );
});
