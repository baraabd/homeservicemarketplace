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
import { AdminMarketplaceController } from './marketplace.controller';
import { AdminMarketplaceService } from './marketplace.service';

describe('admin notification detail', () => {
  let app: INestApplication;
  let roles: string[];
  const root = '/v1/admin/marketplace/';
  const db = {
    userRole: { findFirst: jest.fn() },
    bid: { findFirst: jest.fn() },
    booking: { findFirst: jest.fn() },
    serviceRequest: { findFirst: jest.fn() },
  };
  const shared = { id: 'item-1', createdAt: new Date(), status: 'PENDING' };
  const job = {
    ...shared,
    request: { category: null },
    requestId: 'r1',
    currency: 'SAR',
    amountScale: 2,
  };

  beforeAll(async () => {
    const ref = await Test.createTestingModule({
      controllers: [AdminMarketplaceController],
      providers: [AdminMarketplaceService, { provide: PrismaService, useValue: { client: db } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest().user = { id: 'admin-1', roles };
          return true;
        },
      })
      .compile();
    app = ref.createNestApplication({ logger: false });
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    roles = ['admin'];
    db.userRole.findFirst.mockResolvedValue({ roleId: 'admin' });
  });
  afterAll(() => app.close());

  it('requires an admin session and checks live membership and permission before lookup', async () => {
    const http = request(app.getHttpServer());
    roles = ['provider'];
    await http.get(root + 'bids/item-1').expect(403);
    expect(db.userRole.findFirst).not.toHaveBeenCalled();
    roles = ['admin'];
    db.userRole.findFirst.mockResolvedValue(null);
    await http.get(root + 'bids/item-1').expect(403);
    const { where } = db.userRole.findFirst.mock.calls[0][0];
    expect(where).toMatchObject({
      userId: 'admin-1',
      role: { name: 'admin', deletedAt: null },
      user: { status: 'ACTIVE', isActive: true, deletedAt: null },
    });
    expect(JSON.stringify(where.user.AND)).toContain('user:read:any');
    expect(db.bid.findFirst).not.toHaveBeenCalled();
  });

  it.each(['messages/a', '__proto__/a', 'bids/invalid%2Fid', 'bids/' + 'a'.repeat(129)])(
    'rejects invalid %s before reading a record',
    async (path) => {
      await request(app.getHttpServer())
        .get(root + path)
        .expect(400);
      expect(db.bid.findFirst).not.toHaveBeenCalled();
      expect(db.booking.findFirst).not.toHaveBeenCalled();
      expect(db.serviceRequest.findFirst).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['bids', 'bid', { ...job, amount: 1234 }, { amount: 1234, requestId: 'r1' }],
    ['bookings', 'booking', { ...job, priceAmount: 2468 }, { amount: 2468, requestId: 'r1' }],
    ['requests', 'serviceRequest', { ...shared, category: null }, { requestId: shared.id }],
  ] as const)(
    'reads just the live %s record, without free text or contact data',
    async (kind, key, row, fields) => {
      const lookup = db[key].findFirst;
      lookup.mockResolvedValueOnce({
        ...row,
        note: 'private',
        addressSnapshot: 'private',
        description: 'private',
        mediaUrls: ['private'],
      });
      const response = await request(app.getHttpServer())
        .get(root + kind + '/' + shared.id)
        .expect(200)
        .expect('Cache-Control', 'private, no-store');
      expect(response.body).toMatchObject({
        id: shared.id,
        status: shared.status,
        kind,
        ...fields,
      });
      expect(JSON.stringify(response.body)).not.toContain('private');
      const { where, select } = lookup.mock.calls[0][0];
      expect(where).toEqual({
        id: shared.id,
        deletedAt: null,
        ...(kind === 'requests'
          ? {}
          : { provider: { deletedAt: null }, request: { deletedAt: null } }),
      });
      expect(JSON.stringify(select)).not.toMatch(
        /note|description|mediaUrls|address|phone|email|seekerUserId/i,
      );
      await request(app.getHttpServer())
        .get(root + kind + '/' + shared.id)
        .expect(404);
    },
  );
});
