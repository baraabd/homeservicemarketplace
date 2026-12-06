import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

const run = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;

run('Support service desk additive migration with legacy tickets', () => {
  jest.setTimeout(120_000);
  let isolated: IsolatedDatabase | undefined;
  let directory: string | undefined;

  beforeAll(async () => {
    // Own the entire temporary database. The legacy schema below deliberately
    // contains only the pre-upgrade support tables; execute the exact checked-in
    // migration, including its enum transaction boundary, against those rows.
    isolated = await createIsolatedDatabase('support_migration');
    const [{ name }] = await isolated.prisma.$queryRaw<Array<{ name: string }>>`
      SELECT current_database() AS name
    `;
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${name}`;
    url.searchParams.set('schema', 'support_legacy');
    const databaseDir = path.resolve(__dirname, '../../../../packages/database');
    const migration = await readFile(
      path.join(databaseDir, 'prisma/migrations/20261206180000_support_service_desk/migration.sql'),
      'utf8',
    );
    const legacy = `
      CREATE SCHEMA IF NOT EXISTS support_legacy;
      SET search_path = support_legacy;
      CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'CLOSED');
      CREATE TYPE "AuditEventType" AS ENUM ('SUPPORT_TICKET_CREATED', 'ADMIN_SUPPORT_CLOSED');
      CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "SupportTicket" (
        "id" TEXT PRIMARY KEY,
        "requesterUserId" TEXT NOT NULL,
        "subject" TEXT NOT NULL,
        "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
        "creationKey" TEXT NOT NULL,
        "closedAt" TIMESTAMP(3),
        "closedByUserId" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      ALTER TABLE "SupportTicket" ADD CONSTRAINT "support_ticket_close_consistent"
        CHECK (
          ("status" = 'OPEN' AND "closedAt" IS NULL AND "closedByUserId" IS NULL)
          OR ("status" = 'CLOSED' AND "closedAt" IS NOT NULL)
        );
      INSERT INTO "User" ("id") VALUES ('requester'), ('operator');
      INSERT INTO "SupportTicket"
        ("id", "requesterUserId", "subject", "creationKey", "createdAt", "updatedAt")
      VALUES
        ('open-one', 'requester', 'First open issue', 'key-one', '2026-01-01', '2026-01-02'),
        ('open-two', 'requester', 'Second open issue', 'key-two', '2026-01-02', '2026-01-03');
      INSERT INTO "SupportTicket"
        ("id", "requesterUserId", "subject", "creationKey", "status", "closedAt", "closedByUserId", "createdAt", "updatedAt")
      VALUES
        ('closed-one', 'requester', 'Previously solved', 'key-three', 'CLOSED', '2026-01-04', 'operator', '2026-01-01', '2026-01-05'),
        ('closed-fallback', 'requester', 'Legacy deleted operator', 'key-four', 'CLOSED', '2026-01-06', NULL, '2026-01-01', '2026-01-06');
    `;
    directory = await mkdtemp(path.join(tmpdir(), 'hsm-support-migration-'));
    const file = path.join(directory, 'legacy-upgrade.sql');
    await writeFile(file, legacy + '\n' + migration);
    const entry = require.resolve('prisma/build/index.js', { paths: [databaseDir] });
    await promisify(execFile)(
      process.execPath,
      [entry, 'db', 'execute', '--file', file, '--url', url.toString()],
      {
        env: process.env,
        timeout: 45_000,
      },
    );
  });

  afterAll(async () => {
    try {
      await isolated?.dispose();
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  });

  it('preserves legacy tickets, assigns unique references and backfills each existing close decision', async () => {
    const db = isolated!.prisma;
    const tickets = await db.$queryRaw<
      Array<{
        id: string;
        ticketNumber: number;
        revision: number;
        queueEnteredAt: Date;
        createdAt: Date;
      }>
    >`
      SELECT "id", "ticketNumber", "revision", "queueEnteredAt", "createdAt"
      FROM support_legacy."SupportTicket" ORDER BY "ticketNumber"
    `;
    expect(tickets).toHaveLength(4);
    expect(new Set(tickets.map((ticket) => ticket.ticketNumber)).size).toBe(4);
    expect(tickets.every((ticket) => ticket.ticketNumber > 0 && ticket.revision === 0)).toBe(true);
    expect(
      tickets.every((ticket) => ticket.queueEnteredAt.getTime() === ticket.createdAt.getTime()),
    ).toBe(true);

    const closures = await db.$queryRaw<
      Array<{
        id: string;
        ticketId: string;
        revision: number;
        resolvedByUserId: string | null;
        resolvedAt: Date;
      }>
    >`
      SELECT "id", "ticketId", "revision", "resolvedByUserId", "resolvedAt"
      FROM support_legacy."SupportTicketResolution" ORDER BY "ticketId"
    `;
    expect(closures).toEqual([
      {
        id: 'support-legacy-close-closed-fallback',
        ticketId: 'closed-fallback',
        revision: 0,
        resolvedByUserId: null,
        resolvedAt: new Date('2026-01-06T00:00:00Z'),
      },
      {
        id: 'support-legacy-close-closed-one',
        ticketId: 'closed-one',
        revision: 0,
        resolvedByUserId: 'operator',
        resolvedAt: new Date('2026-01-04T00:00:00Z'),
      },
    ]);
    const [next] = await db.$queryRaw<Array<{ ticketNumber: number }>>`
      INSERT INTO support_legacy."SupportTicket" ("id", "requesterUserId", "subject", "creationKey")
      VALUES ('new-after-upgrade', 'requester', 'New issue', 'new-key') RETURNING "ticketNumber"
    `;
    expect(next.ticketNumber).toBeGreaterThan(
      Math.max(...tickets.map((ticket) => ticket.ticketNumber)),
    );
  });

  it('enforces active assignment and rating constraints while retaining feedback across later decisions', async () => {
    const db = isolated!.prisma;
    // The widened lifecycle constraint still rejects inconsistent close data.
    await expect(db.$executeRaw`
      UPDATE support_legacy."SupportTicket" SET "status" = 'CLOSED' WHERE "id" = 'open-one'
    `).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
    await expect(db.$executeRaw`
      UPDATE support_legacy."SupportTicket" SET "status" = 'PENDING' WHERE "id" = 'closed-one'
    `).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
    await db.$executeRaw`
      UPDATE support_legacy."SupportTicket"
      SET "status" = 'IN_PROGRESS', "assignedToUserId" = 'operator' WHERE "id" = 'open-one'
    `;
    await expect(db.$executeRaw`
      UPDATE support_legacy."SupportTicket"
      SET "status" = 'IN_PROGRESS', "assignedToUserId" = 'operator' WHERE "id" = 'open-two'
    `).rejects.toMatchObject({ code: 'P2010', meta: { code: '23505' } });
    await db.$executeRaw`UPDATE support_legacy."SupportTicket" SET "status" = 'PENDING' WHERE "id" = 'open-one'`;
    await db.$executeRaw`
      UPDATE support_legacy."SupportTicket"
      SET "status" = 'IN_PROGRESS', "assignedToUserId" = 'operator' WHERE "id" = 'open-two'
    `;
    await db.$executeRaw`
      INSERT INTO support_legacy."SupportTicketRating" ("id", "resolutionId", "score", "comment")
      VALUES ('legacy-feedback', 'support-legacy-close-closed-one', 4, 'Solution was useful')
    `;
    await expect(db.$executeRaw`
      INSERT INTO support_legacy."SupportTicketRating" ("id", "resolutionId", "score")
      VALUES ('duplicate-feedback', 'support-legacy-close-closed-one', 5)
    `).rejects.toMatchObject({ code: 'P2010', meta: { code: '23505' } });
    await expect(db.$executeRaw`
      INSERT INTO support_legacy."SupportTicketRating" ("id", "resolutionId", "score")
      VALUES ('invalid-feedback', 'support-legacy-close-closed-fallback', 6)
    `).rejects.toMatchObject({ code: 'P2010', meta: { code: '23514' } });
    await db.$executeRaw`
      UPDATE support_legacy."SupportTicket" SET "status" = 'OPEN', "revision" = 1,
        "closedAt" = NULL, "closedByUserId" = NULL WHERE "id" = 'closed-one'
    `;
    await db.$executeRaw`
      INSERT INTO support_legacy."SupportTicketResolution" ("id", "ticketId", "revision", "resolvedByUserId", "summary")
      VALUES ('second-resolution', 'closed-one', 2, 'operator', 'Additional repair completed')
    `;
    await db.$executeRaw`
      UPDATE support_legacy."SupportTicket" SET "status" = 'CLOSED', "revision" = 2,
        "closedAt" = CURRENT_TIMESTAMP, "closedByUserId" = 'operator' WHERE "id" = 'closed-one'
    `;
    const history = await db.$queryRaw<Array<{ id: string; score: number | null }>>`
      SELECT r."id", f."score" FROM support_legacy."SupportTicketResolution" r
      LEFT JOIN support_legacy."SupportTicketRating" f ON f."resolutionId" = r."id"
      WHERE r."ticketId" = 'closed-one' ORDER BY r."revision"
    `;
    expect(history).toEqual([
      { id: 'support-legacy-close-closed-one', score: 4 },
      { id: 'second-resolution', score: null },
    ]);
  });
});
