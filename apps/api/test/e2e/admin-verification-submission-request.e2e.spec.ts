import {
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AdminVerificationSubmissionRequestController } from '../../src/modules/admin/verification/admin-verification-submission-request.controller';
import { AdminVerificationSubmissionRequestService } from '../../src/modules/admin/verification/admin-verification-submission-request.service';
import { JwtAuthGuard } from '../../src/modules/iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../../src/modules/iam/authentication/guards/csrf.guard';
import { PermissionResolverService } from '../../src/modules/iam/authorization/services/permission-resolver.service';

describe('verification completion request HTTP boundary', () => {
  let app: INestApplication;
  let authenticated = true;
  let csrfAccepted = true;
  let canDecide = true;
  const command = jest.fn(async (_userId: string, _caseId: string, _input: unknown) => ({
    caseId: 'synthetic-case',
    state: 'DRAFT',
    sent: true,
    requestedAt: '2026-12-06T09:00:00.000Z',
  }));
  const resolveFreshForUser = jest.fn(
    async () => new Set(canDecide ? ['verification:decide'] : []),
  );
  const send = (
    body: Record<string, unknown> = { expectedState: 'DRAFT', expectedSubmittedAt: null },
  ) =>
    request(app.getHttpServer())
      .post('/v1/admin/verification/cases/synthetic-case/request-submission')
      .send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminVerificationSubmissionRequestController],
      providers: [
        { provide: AdminVerificationSubmissionRequestService, useValue: { request: command } },
        { provide: PermissionResolverService, useValue: { resolveFreshForUser } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          if (!authenticated) throw new UnauthorizedException();
          context.switchToHttp().getRequest().user = { id: 'synthetic-reviewer', roles: [] };
          return true;
        },
      })
      .overrideGuard(CsrfGuard)
      .useValue({
        canActivate() {
          if (!csrfAccepted) throw new ForbiddenException();
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    authenticated = true;
    csrfAccepted = true;
    canDecide = true;
    command.mockClear();
    resolveFreshForUser.mockClear();
  });
  afterAll(async () => app?.close());

  it('passes a validated current draft to the service after resolving live permissions', async () => {
    await send().expect(200);
    expect(command).toHaveBeenCalledWith('synthetic-reviewer', 'synthetic-case', {
      expectedState: 'DRAFT',
      expectedSubmittedAt: null,
    });
    expect(resolveFreshForUser).toHaveBeenCalledWith('synthetic-reviewer');
  });

  it.each([
    { expectedState: 'DRAFT' },
    { expectedState: 'VERIFIED', expectedSubmittedAt: null },
    { expectedState: 'ACTION_REQUIRED', expectedSubmittedAt: 'not-a-date' },
    { expectedState: 'DRAFT', expectedSubmittedAt: null, reviewerNotes: 'private prose' },
  ])('refuses invalid or extra body fields before sending a reminder', async (body) => {
    await send(body).expect(400);
    expect(command).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated request', async () => {
    authenticated = false;
    await send().expect(401);
    expect(command).not.toHaveBeenCalled();
  });

  it('refuses an immediately revoked decision permission', async () => {
    canDecide = false;
    await send().expect(403);
    expect(command).not.toHaveBeenCalled();
  });

  it('requires the CSRF guard before mutation', async () => {
    csrfAccepted = false;
    await send().expect(403);
    expect(command).not.toHaveBeenCalled();
  });
});
