import { randomUUID } from 'node:crypto';
import { isValidEntityCode } from '@homeservicemarketplace/contracts';
import { PrismaClient } from '@homeservicemarketplace/database';

const dbDescribe = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
jest.setTimeout(60_000);

dbDescribe('atomic public-code assignment in PostgreSQL', () => {
  let db: PrismaClient;
  const prefix = 'it-code-' + randomUUID();
  const firstName = 'Synthetic';
  const lastName = 'Reference';
  beforeAll(() => {
    db = new PrismaClient();
  });
  afterAll(async () => {
    await db.providerProfile.deleteMany({ where: { userId: { startsWith: prefix } } });
    await db.user.deleteMany({ where: { id: { startsWith: prefix } } });
    await db.$disconnect();
  });

  it('issues codes for nested creates, preserving both identity and original year', async () => {
    const createdAt = new Date('2026-12-31T23:59:59.999Z');
    const user = await db.user.create({
      data: {
        id: prefix,
        email: prefix + '@example.test',
        firstName,
        lastName,
        createdAt,
        providerProfile: {
          create: {
            displayName: 'Test',
            initials: 'TE',
            createdAt: new Date('2027-01-01T00:00:00.000Z'),
          },
        },
      },
      include: { providerProfile: true },
    });
    expect(user.publicCode.startsWith('U26')).toBe(true);
    expect(isValidEntityCode(user.publicCode, 'user')).toBe(true);
    expect(user.providerProfile?.publicCode.startsWith('P27')).toBe(true);
    expect(isValidEntityCode(user.providerProfile?.publicCode, 'providerProfile')).toBe(true);
    expect(user.providerProfile?.userId).toBe(prefix);

    const modified = await db.user.update({
      where: { publicCode: user.publicCode },
      data: { createdAt: new Date('2028-04-04T00:00:00Z'), firstName: 'Amended' },
    });
    expect(modified.id).toBe(prefix);
    expect(modified.publicCode).toBe(user.publicCode);
    await expect(
      db.user.update({ where: { id: prefix }, data: { publicCode: 'U267Z6YK5' } }),
    ).rejects.toThrow('Immutable public code');
  });

  it('issues distinct labels on parallel bulk inserts and propagates unrelated P2002', async () => {
    const rows = await Promise.all(
      Array.from({ length: 4 }, (_, batch) =>
        db.user.createManyAndReturn({
          data: Array.from({ length: 8 }, (_, i) => ({
            id: prefix + '-' + batch + '-' + i,
            email: prefix + '-' + batch + '-' + i + '@example.test',
            firstName,
            lastName,
          })),
          select: { id: true, publicCode: true },
        }),
      ),
    );
    const codes = rows.flat().map((row) => row.publicCode);
    expect(new Set(codes).size).toBe(32);
    expect(codes.every((code) => isValidEntityCode(code, 'user'))).toBe(true);
    await expect(
      db.user.create({
        data: { firstName, lastName, email: prefix + '-unique@example.test', id: rows[0][0].id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});
