// Pins the JwtAuthGuard contract: @Public() routes bypass entirely, any
// passport failure normalizes to a single AUTH_INVALID_CREDENTIALS code
// (no passport-internal leakage).

import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { STAFF_ROLES, hasStaffRole } from '@homeservicemarketplace/contracts';
import { STAFF_ACCESS_KEY } from '../decorators/staff-access.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';
import { TECHNICAL_ACCESS_KEY } from '../decorators/technical-access.decorator';

function baseCtx(): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({}),
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe('JwtAuthGuard', () => {
  it('short-circuits for @Public() routes without invoking passport', () => {
    const reflector = new Reflector();
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockImplementation(((metadataKey: unknown) =>
        metadataKey === IS_PUBLIC_KEY ? true : undefined) as never);
    const guard = new JwtAuthGuard(reflector, {} as never);
    expect(guard.canActivate(baseCtx())).toBe(true);
  });

  it('handleRequest normalizes any passport error to AUTH_INVALID_CREDENTIALS', () => {
    const guard = new JwtAuthGuard(new Reflector(), {} as never);
    expect(() => guard.handleRequest(new Error('jwt expired'), null)).toThrow(
      UnauthorizedException,
    );
    try {
      guard.handleRequest(new Error('any passport-internal message'), null);
      fail('expected UnauthorizedException');
    } catch (err) {
      const response = (err as UnauthorizedException).getResponse() as { code: string };
      expect(response.code).toBe('AUTH_INVALID_CREDENTIALS');
    }
  });

  it('handleRequest rejects missing user (e.g. extractor returned null)', () => {
    const guard = new JwtAuthGuard(new Reflector(), {} as never);
    expect(() => guard.handleRequest(null, null)).toThrow(UnauthorizedException);
  });

  it('handleRequest returns the user when auth succeeded', () => {
    const guard = new JwtAuthGuard(new Reflector(), {} as never);
    const user = { id: 'u', sessionId: 's', jti: 'j', roles: ['customer'] };
    expect(guard.handleRequest(null, user)).toBe(user);
  });

  it.each(STAFF_ROLES.filter((role) => hasStaffRole([role])))(
    'confines %s to explicitly marked routes',
    (role) => {
      const reflector = new Reflector();
      const guard = new JwtAuthGuard(reflector, {} as never);
      const user = { id: 'staff', roles: [role] };
      expect(() => guard.handleRequest(null, user, undefined, baseCtx())).toThrow(
        ForbiddenException,
      );
      jest
        .spyOn(reflector, 'getAllAndOverride')
        .mockImplementation(((key: unknown) => key === STAFF_ACCESS_KEY) as never);
      expect(guard.handleRequest(null, user, undefined, baseCtx())).toBe(user);
      for (const incompatible of ['admin', 'technical', 'customer', 'provider']) {
        expect(() =>
          guard.handleRequest(null, { ...user, roles: [role, incompatible] }, undefined, baseCtx()),
        ).toThrow(ForbiddenException);
      }
    },
  );

  it('confines technical tokens without admin authority to scoped routes', () => {
    const guard = new JwtAuthGuard(new Reflector(), {} as never);
    for (const roles of [['technical'], ['technical', 'customer'], ['technical', 'provider']]) {
      expect(() => guard.handleRequest(null, { id: 'staff', roles }, undefined, baseCtx())).toThrow(
        ForbiddenException,
      );
    }
  });

  it('lets combined admin and technical accounts reach ordinary admin permission checks', () => {
    const guard = new JwtAuthGuard(new Reflector(), {} as never);
    const user = { id: 'staff', roles: ['admin', 'technical'] };
    expect(guard.handleRequest(null, user, undefined, baseCtx())).toBe(user);
  });

  it('admits a technical token only on an explicitly scoped route', () => {
    const reflector = new Reflector();
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockImplementation(((key: unknown) => key === TECHNICAL_ACCESS_KEY) as never);
    const guard = new JwtAuthGuard(reflector, {} as never);
    const user = { id: 'staff', roles: ['technical'] };
    expect(guard.handleRequest(null, user, undefined, baseCtx())).toBe(user);
  });
});
