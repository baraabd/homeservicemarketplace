import { Controller, type ExecutionContext, Post } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { defer, lastValueFrom } from 'rxjs';
import request from 'supertest';

import { MarketplaceWriteAdmission } from '../../../infrastructure/prisma/marketplace-write-admission';
import { CurrentUser } from './decorators/current-user.decorator';
import { QueuedWriteSessionInterceptor } from './queued-write-session.interceptor';
import { SessionValidationService } from './services/session-validation.service';
import type { AuthenticatedUser } from './types/authenticated-user';

function actor(id: string): AuthenticatedUser {
  return {
    id,
    sessionId: 'sid-' + id,
    jti: 'original-' + id,
    accessExpiresAtSeconds: Math.floor(Date.now() / 1000) + 60,
    roles: [],
  };
}

function hold(queue: MarketplaceWriteAdmission) {
  let release!: () => void;
  const done = queue.run(
    'room:shared',
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  return { release, done };
}

describe('Queued authenticated HTTP writes', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['revocation', 'rotation'])(
    'keeps actors isolated through Nest dispatch and releases the slot after session %s',
    async (reason) => {
      const written: string[] = [];
      const queue = new MarketplaceWriteAdmission();
      const gate = hold(queue);
      let admitted!: () => void;
      const queued = new Promise<void>((resolve) => {
        admitted = resolve;
      });
      const lookup = jest.fn(async (id: string) => {
        const owner = id.slice(4);
        return {
          id,
          userId: owner,
          currentJti:
            owner === 'blocked' && reason === 'rotation' ? 'replacement' : 'original-' + owner,
          revokedAt: owner === 'blocked' && reason === 'revocation' ? new Date() : null,
          expiresAt: new Date(Date.now() + 60_000),
          user: { id: owner, status: 'ACTIVE', isActive: true, deletedAt: null },
        };
      });

      @Controller()
      class WriteFixture {
        @Post()
        async write(@CurrentUser() user: AuthenticatedUser) {
          await Promise.resolve();
          const result = queue.run('room:shared', async () => {
            written.push(user.id);
            return { ok: true };
          });
          if (user.id === 'blocked') admitted();
          if (user.id === 'live') gate.release();
          return result;
        }
      }

      const moduleRef = await Test.createTestingModule({
        controllers: [WriteFixture],
        providers: [
          {
            provide: SessionValidationService,
            useValue: new SessionValidationService({ findByIdWithUserStanding: lookup } as never),
          },
          { provide: APP_INTERCEPTOR, useClass: QueuedWriteSessionInterceptor },
        ],
      }).compile();
      const app = moduleRef.createNestApplication();
      // Simulate three different identities already verified by JwtAuthGuard.
      const actors = [actor('blocked'), actor('live'), actor('immediate')];
      app.useGlobalGuards({
        canActivate(ctx: ExecutionContext) {
          ctx.switchToHttp().getRequest().user = actors.shift();
          return true;
        },
      });
      try {
        await app.init();
        const send = () =>
          request(app.getHttpServer())
            .post('/')
            .then((res) => res);
        const blocked = send();
        await queued;
        const live = send();
        const [denied, ok] = await Promise.all([blocked, live]);
        expect(denied.status).toBe(401);
        expect(denied.body.code).toBe('AUTH_INVALID_CREDENTIALS');
        expect(ok.status).toBe(201);
        expect((await send()).status).toBe(201);
        expect(written).toEqual(['live', 'immediate']);
        expect(lookup.mock.calls).toEqual([['sid-blocked'], ['sid-live']]);
      } finally {
        gate.release();
        await gate.done;
        await app.close();
      }
    },
  );

  it.each(['while waiting', 'during validation'])(
    'denies signed access expiry %s, even for an active session',
    async (when) => {
      const queue = new MarketplaceWriteAdmission();
      const gate = hold(queue);
      const user = actor('owner');
      const expiry = user.accessExpiresAtSeconds! * 1_000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(expiry - 1);
      const write = jest.fn(async () => true);
      const sessions = {
        assertSessionActive: jest.fn(async () => {
          clock.mockReturnValue(expiry);
        }),
      };
      const interceptor = new QueuedWriteSessionInterceptor(sessions as never);
      const context = {
        getType: () => 'http',
        switchToHttp: () => ({ getRequest: () => ({ method: 'POST', user }) }),
      } as unknown as ExecutionContext;
      const result = lastValueFrom(
        interceptor.intercept(context, {
          handle: () => defer(() => queue.run('room:shared', write)),
        }),
      );
      if (when === 'while waiting') clock.mockReturnValue(expiry);
      gate.release();
      await expect(result).rejects.toMatchObject({
        status: 401,
        response: { code: 'AUTH_INVALID_CREDENTIALS' },
      });
      expect(sessions.assertSessionActive).toHaveBeenCalledTimes(when === 'while waiting' ? 0 : 1);
      expect(write).not.toHaveBeenCalled();
      await gate.done;
      await expect(queue.run('room:shared', write)).resolves.toBe(true);
    },
  );
});
