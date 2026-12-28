import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  TechnicianCoordinates,
  TechnicianLocation,
  TechnicianShare,
} from '@homeservicemarketplace/contracts';
import { BookingRepository } from '../../infrastructure/persistence/bookings/booking.repository';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { AppError } from '../../shared/errors/app-error';

const LIFETIME_MS = 45_000;

// Compare ownership and replace/delete in one operation across API replicas.
// A delayed GPS update cannot resurrect a stopped share, nor can cleanup from
// another device erase a newer share. Expiry is absolute even after a retry.
const CHANGE_SHARE = `
local current = redis.call('GET', KEYS[1])
if not current or cjson.decode(current).shareId ~= ARGV[1] then return 0 end
if not ARGV[2] then return redis.call('DEL', KEYS[1]) end
redis.call('SET', KEYS[1], ARGV[2], 'PXAT', ARGV[3])
return 1
`;

type StoredShare = TechnicianShare & Pick<TechnicianLocation, 'point'> & { expiresAt: number };

@Injectable()
export class TechnicianLocationService {
  constructor(
    private readonly bookings: BookingRepository,
    private readonly redis: RedisService,
  ) {}

  private async key(
    id: string,
    participant: { providerUserId: string } | { seekerUserId: string },
  ) {
    const row = await this.bookings.findEnRouteBooking(id, participant);
    if (!row) throw new AppError('NOT_FOUND', 'Booking unavailable.', 404);
    if (!this.redis.isReady())
      throw new AppError('DEPENDENCY_UNAVAILABLE', 'Location unavailable.', 503);
    return `booking-location:${row.id}:${row.providerId}:${row.seekerUserId}`;
  }

  async start(providerUserId: string, id: string): Promise<TechnicianShare> {
    const key = await this.key(id, { providerUserId });
    const share: StoredShare = {
      shareId: randomUUID(),
      point: null,
      expiresAt: Date.now() + LIFETIME_MS,
    };
    await this.redis.getClient().set(key, JSON.stringify(share), 'PXAT', share.expiresAt);
    return { shareId: share.shareId };
  }

  async update(providerUserId: string, id: string, input: TechnicianShare & TechnicianCoordinates) {
    const now = Date.now();
    const key = await this.key(id, { providerUserId });
    const { shareId, lat, lng, accuracyMeters } = input;
    const share: StoredShare = {
      shareId,
      point: { lat, lng, accuracyMeters, updatedAt: new Date(now).toISOString() },
      expiresAt: now + LIFETIME_MS,
    };
    const accepted = await this.redis
      .getClient()
      .eval(CHANGE_SHARE, 1, key, shareId, JSON.stringify(share), share.expiresAt);
    if (!accepted) throw new AppError('CONFLICT', 'Location sharing ended.', 409);
  }

  async stop(providerUserId: string, id: string, shareId: string) {
    const key = await this.key(id, { providerUserId });
    await this.redis.getClient().eval(CHANGE_SHARE, 1, key, shareId);
  }

  async read(seekerUserId: string, id: string): Promise<TechnicianLocation> {
    const key = await this.key(id, { seekerUserId });
    const raw = await this.redis.getClient().get(key);
    const share: StoredShare | null = raw ? JSON.parse(raw) : null;
    const remainingMs = share ? share.expiresAt - Date.now() : 0;
    return share?.point && remainingMs > 0
      ? { point: share.point, remainingMs }
      : { point: null, remainingMs: 0 };
  }
}
