import { randomUUID } from 'node:crypto';
import type { PrismaClient, PushDevice } from '@homeservicemarketplace/database';
import { PushDeviceRepository } from '../../src/infrastructure/persistence/notifications/push-device.repository';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { fixturePrefix } from '../support/db-isolation';

const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
suite('Push device session scope (real PostgreSQL)', () => {
  const userId = fixturePrefix('push') + randomUUID();
  const familyId = randomUUID();
  const row: Omit<PushDevice, 'updatedAt'> = {
    id: randomUUID(),
    userId,
    familyId,
    channel: 'apns',
    surface: 'provider',
    language: 'ar',
    envelope: Uint8Array.from([1, 2, 3]),
  };
  let db: PrismaClient;
  let repository: PushDeviceRepository;
  function issue() {
    return db.session.create({
      data: {
        userId,
        familyId,
        currentJti: randomUUID(),
        tokenHash: randomUUID(),
        expiresAt: new Date(Date.now() + 300000),
        clientKind: 'MOBILE',
        userAgent: 'test',
        ipAddress: '127.0.0.1',
      },
    });
  }
  beforeAll(async () => {
    db = (await import('@homeservicemarketplace/database')).prisma;
    repository = new PushDeviceRepository({ client: db } as PrismaService);
    await db.user.create({
      data: {
        id: userId,
        email: userId + '@example.test',
        firstName: 'Push',
        lastName: 'Test',
        status: 'ACTIVE',
      },
    });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  it('keeps the subscription through session rotation, isolates experiences, and stops on logout', async () => {
    const session = await issue();
    await expect(repository.session(userId, session.id)).resolves.toBe(familyId);
    await expect(repository.session('someone-else', session.id)).rejects.toMatchObject({
      status: 401,
    });
    await repository.save(row);
    await repository.save({ ...row, id: randomUUID() });
    expect(await repository.active(userId, 'provider')).toHaveLength(1);
    expect(await repository.active(userId, 'seeker')).toHaveLength(0);
    expect(await repository.active('someone-else', 'provider')).toHaveLength(0);
    await db.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    await issue();
    expect(await repository.active(userId, 'provider')).toHaveLength(1);
    await db.session.updateMany({ where: { userId }, data: { revokedAt: new Date() } });
    expect(await repository.active(userId, 'provider')).toHaveLength(0);
    await expect(repository.save(row)).rejects.toMatchObject({ status: 401 });
    await repository.remove(userId, familyId);
    expect(await repository.registered(userId, familyId, 'apns')).toBe(false);
  });
});
