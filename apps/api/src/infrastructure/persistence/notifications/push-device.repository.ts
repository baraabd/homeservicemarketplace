import { lockAuthAccount } from '../iam/auth-account-lock';
import { Injectable } from '@nestjs/common';
import type { PushDevice } from '@homeservicemarketplace/database';
import { PrismaService } from '../../prisma/prisma.service';
import { AppError } from '../../../shared/errors/app-error';

@Injectable()
export class PushDeviceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async session(userId: string, sessionId: string) {
    const row = await this.prisma.client.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { familyId: true },
    });
    if (!row) throw new AppError('UNAUTHORIZED', 'Session expired.', 401);
    return row.familyId;
  }

  async registered(userId: string, familyId: string, channel: string) {
    return Boolean(
      await this.prisma.client.pushDevice.findFirst({
        where: { userId, familyId, channel },
        select: { id: true },
      }),
    );
  }

  async save(row: Omit<PushDevice, 'updatedAt'>) {
    const db = this.prisma.client;
    // A provider may rotate its token. A shared device may change accounts.
    // In either case there must only be one active owner of an endpoint.
    await db.$transaction(async (tx) => {
      await lockAuthAccount(tx, row.userId);
      const session = await tx.session.findFirst({
        where: {
          familyId: row.familyId,
          userId: row.userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { isActive: true, status: 'ACTIVE', deletedAt: null },
        },
        select: { id: true },
      });
      if (!session) throw new AppError('UNAUTHORIZED', 'Session expired.', 401);
      await tx.pushDevice.deleteMany({
        where: { familyId: row.familyId, userId: row.userId, id: { not: row.id } },
      });
      await tx.pushDevice.upsert({ where: { id: row.id }, create: row, update: row });
    });
  }

  async remove(userId: string, familyId: string, id?: string, updatedAt?: Date) {
    await this.prisma.client.pushDevice.deleteMany({ where: { userId, familyId, id, updatedAt } });
  }

  active(userId: string, surface: 'seeker' | 'provider') {
    // Match the current session family at dispatch time, not the original
    // session row (rotated by refresh). Never send to a revoked family.
    return this.prisma.client.$queryRaw<PushDevice[]>`
      SELECT d.* FROM "PushDevice" d
        JOIN "User" u ON u."id" = d."userId"
        WHERE d."userId" = ${userId} AND d."surface" IN (${surface}, 'both')
          AND u."isActive" AND u."status" = 'ACTIVE' AND u."deletedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "Session" s WHERE s."familyId" = d."familyId"
              AND s."userId" = d."userId" AND s."revokedAt" IS NULL AND s."expiresAt" > (NOW() AT TIME ZONE 'UTC')
          )
        ORDER BY d."updatedAt" DESC LIMIT 16
    `;
  }
}
