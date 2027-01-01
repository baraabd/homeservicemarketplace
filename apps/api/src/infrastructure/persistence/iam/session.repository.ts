import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type AccountStatus,
  type ClientKind,
  type PrismaTx,
  type Session,
} from '@homeservicemarketplace/database';

import { PrismaService } from '../../prisma/prisma.service';
import { FreshReadBatch } from '../fresh-read-batch';

// Narrow projection used by the per-request session check (D-2).
export interface SessionWithUserStanding {
  id: string;
  userId: string;
  currentJti: string;
  clientKind: ClientKind;
  staff?: boolean;
  revokedAt: Date | null;
  expiresAt: Date;
  user: {
    id: string;
    status: AccountStatus;
    isActive: boolean;
    deletedAt: Date | null;
  } | null;
}

type SessionStandingRow = Omit<SessionWithUserStanding, 'user'> & {
  standingUserId: string | null;
  standingStatus: AccountStatus;
  standingIsActive: boolean;
  standingDeletedAt: Date | null;
};

export interface CreateSessionInput {
  userId: string;
  familyId: string;
  parentJti: string | null;
  currentJti: string;
  tokenHash: string;
  ipAddress: string;
  userAgent: string;
  clientKind: ClientKind;
  expiresAt: Date;
}

@Injectable()
export class SessionRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: PrismaTx) {
    return tx ?? this.prisma.client;
  }

  create(input: CreateSessionInput, tx?: PrismaTx): Promise<Session> {
    return this.db(tx).session.create({ data: input });
  }

  findByTokenHash(tokenHash: string, tx?: PrismaTx): Promise<Session | null> {
    return this.db(tx).session.findUnique({ where: { tokenHash } });
  }

  findById(id: string, tx?: PrismaTx): Promise<Session | null> {
    return this.db(tx).session.findUnique({ where: { id } });
  }

  // D-2 — the authoritative per-request session check.
  //
  // ONE SQL statement, keyed on the primary key, that returns everything
  // SessionValidationService.assertSessionActive needs: the session row's
  // ownership / jti / revocation / expiry AND the owning user's standing.
  // Prisma's default relation strategy issued separate Session and User
  // statements for the former nested select. Use a parameterized join so
  // current-membership guards can run without increasing the R27 read budget.
  //
  // The user selection is deliberately narrow — only the columns that decide
  // standing — so this hot path never drags mfaSecret into
  // memory on every authenticated request.
  private readonly standing = new FreshReadBatch<string, SessionWithUserStanding | null>((ids) =>
    this.readStanding(ids),
  );

  findByIdWithUserStanding(id: string, tx?: PrismaTx): Promise<SessionWithUserStanding | null> {
    // Transactional reads must never share a snapshot with another caller.
    if (tx) return this.readStanding([id], tx).then(([row]) => row);
    return this.standing.get(id);
  }

  private async readStanding(
    ids: string[],
    tx?: PrismaTx,
  ): Promise<Array<SessionWithUserStanding | null>> {
    const rows = await this.db(tx).$queryRaw<SessionStandingRow[]>(Prisma.sql`
      SELECT s."id", s."userId", s."currentJti", s."clientKind", s."revokedAt", s."expiresAt",
             (staff."userId" IS NOT NULL) AS staff,
             u."id" AS "standingUserId", u."status" AS "standingStatus",
             u."isActive" AS "standingIsActive", u."deletedAt" AS "standingDeletedAt"
      FROM "Session" s
      LEFT JOIN "User" u ON u."id" = s."userId"
      LEFT JOIN "StaffAccount" staff ON staff."userId" = u."id"
      WHERE s."id" = ANY(${ids}::text[])
        AND (staff."userId" IS NULL OR (
          staff."acceptedAt" IS NOT NULL AND u."email" IS NOT NULL
          AND (u."emailVerifiedAt" IS NOT NULL
            OR (u."phoneNumber" IS NOT NULL AND u."phoneVerifiedAt" IS NOT NULL))
          AND (staff."expiresAt" IS NULL OR staff."expiresAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))
          AND (u."lockedUntil" IS NULL OR u."lockedUntil" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))
        ))
    `);
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => {
      const row = byId.get(id);
      if (!row) return null;
      return {
        id: row.id,
        userId: row.userId,
        currentJti: row.currentJti,
        clientKind: row.clientKind,
        ...(row.staff ? { staff: true } : {}),
        revokedAt: row.revokedAt,
        expiresAt: row.expiresAt,
        user:
          row.standingUserId === null
            ? null
            : {
                id: row.standingUserId,
                status: row.standingStatus,
                isActive: row.standingIsActive,
                deletedAt: row.standingDeletedAt,
              },
      };
    });
  }

  listActiveByUser(userId: string, tx?: PrismaTx): Promise<Session[]> {
    return this.db(tx).session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
    });
  }

  listActiveFamilyIds(familyId: string, tx: PrismaTx): Promise<Array<{ id: string }>> {
    return tx.session.findMany({ where: { familyId, revokedAt: null }, select: { id: true } });
  }

  // Atomic rotate: only proceeds if the source row is still non-revoked.
  // Returns the affected row count; caller treats 0 as a replay.
  async markRevokedIfActive(id: string, tx?: PrismaTx): Promise<number> {
    const result = await this.db(tx).session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  revokeFamily(familyId: string, tx?: PrismaTx): Promise<{ count: number }> {
    return this.db(tx).session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  revokeAllForUser(userId: string, tx?: PrismaTx): Promise<{ count: number }> {
    return this.db(tx).session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  revokeById(id: string, tx?: PrismaTx): Promise<{ count: number }> {
    return this.db(tx).session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  touchLastUsed(id: string, tx?: PrismaTx): Promise<Session> {
    return this.db(tx).session.update({
      where: { id },
      data: { lastUsedAt: new Date() },
    });
  }
}
