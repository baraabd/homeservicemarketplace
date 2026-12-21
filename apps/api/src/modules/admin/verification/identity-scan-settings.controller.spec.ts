import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { PrismaService } from '../../../infrastructure/prisma/prisma.service';
import { JwtAuthGuard } from '../../iam/authentication/guards/jwt-auth.guard';
import { IdentityScanSettingsController } from './identity-scan-settings.controller';
import { IdentityScanSettingsService } from './identity-scan-settings.service';

describe('identity scan settings HTTP authorization', () => {
  const path = '/v1/admin/verification/scan-settings';
  const liveRole = jest.fn();
  const settings = { read: jest.fn(), update: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [IdentityScanSettingsController],
      providers: [
        { provide: PrismaService, useValue: { client: { userRole: { findFirst: liveRole } } } },
        { provide: IdentityScanSettingsService, useValue: settings },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest();
          req.user = { id: 'manager', roles: ['admin'] };
          req.authTransport = 'cookie';
          req.cookies = { hsm_csrf: 'example' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });

  afterAll(async () => app.close());
  beforeEach(() => {
    liveRole.mockResolvedValue({ roleId: 'admin' });
  });

  it('refuses stale membership or missing policy access before reading or probing', async () => {
    liveRole.mockResolvedValue(null);
    const http = request(app.getHttpServer());
    await http.get(path).expect(403);
    await http
      .post(path + '/test')
      .set('x-csrf-token', 'example')
      .expect(403);
    await http.put(path).set('x-csrf-token', 'example').send({ mode: 'MANUAL' }).expect(403);
    expect(liveRole).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(liveRole.mock.calls[0])).toContain('verification:policy:manage');
    expect(settings.read).not.toHaveBeenCalled();
    expect(settings.update).not.toHaveBeenCalled();
  });

  it('requires CSRF protection for cookie-based probes and writes', async () => {
    const http = request(app.getHttpServer());
    await http.post(path + '/test').expect(403);
    await http.put(path).send({ mode: 'MANUAL' }).expect(403);
    expect(settings.read).not.toHaveBeenCalled();
    expect(settings.update).not.toHaveBeenCalled();
  });

  it('rejects unknown modes and attempts to configure scanner addresses', async () => {
    const http = request(app.getHttpServer());
    for (const body of [{ mode: 'NONE' }, { mode: 'MANUAL', host: 'example.invalid' }, {}]) {
      await http.put(path).set('x-csrf-token', 'example').send(body).expect(400);
    }
    expect(settings.update).not.toHaveBeenCalled();
  });

  it('reads with no-store, tests on demand, and binds the choice to the authenticated user', async () => {
    const http = request(app.getHttpServer());
    await http.get(path).expect('Cache-Control', 'private, no-store').expect(200);
    expect(settings.read).toHaveBeenCalledWith();
    await http
      .post(path + '/test')
      .set('x-csrf-token', 'example')
      .expect(200);
    expect(settings.read).toHaveBeenLastCalledWith(true);
    await http.put(path).set('x-csrf-token', 'example').send({ mode: 'MANUAL' }).expect(200);
    expect(settings.update).toHaveBeenCalledWith('manager', 'MANUAL');
  });
});
