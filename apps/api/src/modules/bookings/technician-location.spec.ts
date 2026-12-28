import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ProviderCapability } from '@homeservicemarketplace/contracts';
import { BookingRepository } from '../../infrastructure/persistence/bookings/booking.repository';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import { JwtAuthGuard } from '../iam/authentication/guards/jwt-auth.guard';
import { CsrfGuard } from '../iam/authentication/guards/csrf.guard';
import { RolesGuard } from '../iam/authorization/guards/roles.guard';
import { ProviderCapabilityGuard } from '../provider/guards/provider-capability.guard';
import { REQUIRED_PROVIDER_CAPABILITY } from '../provider/guards/require-capability.decorator';
import {
  LocationDto,
  ProviderLocationController,
  SeekerLocationController,
} from './technician-location.controller';
import { TechnicianLocationService } from './technician-location.service';

const fix = { shareId: randomUUID(), lat: 36.2, lng: 37.1, accuracyMeters: 15 };
const validate = (input: unknown) =>
  new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }).transform(
    input,
    { type: 'body', metatype: LocationDto },
  );

describe('Booking location', () => {
  it('requires the booking-management capability, role and CSRF on every sharing command', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, ProviderLocationController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
      ProviderCapabilityGuard,
      CsrfGuard,
    ]);
    expect(Reflect.getMetadata(REQUIRED_PROVIDER_CAPABILITY, ProviderLocationController)).toBe(
      ProviderCapability.ManageBookings,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, SeekerLocationController)).toContain(JwtAuthGuard);
  });

  it('accepts a bounded, typed coordinate', async () => {
    await expect(validate(fix)).resolves.toEqual(fix);
  });
  it.each([
    { lat: 90.01 },
    { lng: -181 },
    { accuracyMeters: -1 },
    { lat: null },
    { lat: '1' },
    { shareId: 'old' },
    { providerUserId: 'other' },
    { updatedAt: new Date() },
  ])('rejects invalid or caller-controlled fields %j', async (input) => {
    await expect(validate({ ...fix, ...input })).rejects.toMatchObject({ status: 400 });
  });

  it('checks both ownership and booking eligibility for every operation before touching Redis', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repository = new BookingRepository({
      client: { booking: { findFirst } },
    } as unknown as PrismaService);
    const getClient = jest.fn();
    const service = new TechnicianLocationService(repository, {
      getClient,
    } as unknown as RedisService);
    const missing = { status: 404 };
    await expect(service.start('pro', 'b')).rejects.toMatchObject(missing);
    await expect(service.update('pro', 'b', fix)).rejects.toMatchObject(missing);
    await expect(service.stop('pro', 'b', fix.shareId)).rejects.toMatchObject(missing);
    await expect(service.read('customer', 'b')).rejects.toMatchObject(missing);

    const filter = {
      id: 'b',
      status: 'SCHEDULED',
      deletedAt: null,
      OR: [{ execution: null }, { execution: { queued: false } }],
    };
    for (const [call] of findFirst.mock.calls.slice(0, 3)) {
      expect(call.where).toMatchObject({ ...filter, provider: { userId: 'pro', deletedAt: null } });
    }
    expect(findFirst.mock.calls[3][0].where).toMatchObject({ ...filter, seekerUserId: 'customer' });
    expect(getClient).not.toHaveBeenCalled();
  });

  it('does not disclose the share ID or an expired point to the customer', async () => {
    const get = jest.fn();
    const repository = {
      findEnRouteBooking: async () => ({ id: 'b', providerId: 'p', seekerUserId: 'c' }),
    };
    const service = new TechnicianLocationService(
      repository as unknown as BookingRepository,
      {
        isReady: () => true,
        getClient: () => ({ get }),
      } as unknown as RedisService,
    );
    const point = { lat: 36.2, lng: 37.1, accuracyMeters: 15, updatedAt: new Date().toISOString() };
    get.mockResolvedValueOnce(
      JSON.stringify({ shareId: fix.shareId, point, expiresAt: Date.now() + 45_000 }),
    );
    await expect(service.read('c', 'b')).resolves.toEqual({
      point,
      remainingMs: expect.any(Number),
    });
    get.mockResolvedValueOnce(
      JSON.stringify({ shareId: fix.shareId, point, expiresAt: Date.now() - 1 }),
    );
    await expect(service.read('c', 'b')).resolves.toEqual({ point: null, remainingMs: 0 });
  });
});
