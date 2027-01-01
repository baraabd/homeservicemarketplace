import { PrismaClient, type PrismaTx } from '@homeservicemarketplace/database';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';

// Real PostgreSQL only. The existing integration-e2e job provides a disposable
// administrator with CREATEDB/CREATEROLE. Tests use two distinct non-superuser
// roles inside a database created by this suite, never application data.
const db = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const roleKinds = ['migrator', 'runtime'] as const;
type RoleKind = (typeof roleKinds)[number];
const tables = [
  'LedgerAccount',
  'LedgerTransaction',
  'LedgerEntry',
  'MoneyReconciliationWindow',
  'MoneyReconciliationRun',
  'MoneyReconciliationObservation',
] as const;

jest.setTimeout(240_000);

db('Financial identity retention (real PostgreSQL, separate database roles)', () => {
  const suffix = randomUUID().replaceAll('-', '');
  const prefix = `it-fi-${suffix}`;
  const roles: Record<RoleKind, string> = {
    migrator: `hsm_it_fi_m_${suffix}`,
    runtime: `hsm_it_fi_r_${suffix}`,
  };
  let database: IsolatedDatabase | undefined;
  let prisma: PrismaClient;
  const createdRoles: string[] = [];
  const baselineDeletes: Array<{ role: RoleKind; accounts: number; windows: number }> = [];
  let historical: Awaited<ReturnType<typeof seedHistory>>;
  let historyBefore: Awaited<ReturnType<typeof historySnapshot>>;

  function asRole<T>(role: RoleKind, task: (tx: PrismaTx) => Promise<T>): Promise<T> {
    return prisma.$transaction(
      async (tx) => {
        // Identifier is derived exclusively from the closed roleKinds set and
        // a generated hexadecimal UUID. SET LOCAL cannot leak into pool reuse.
        await tx.$executeRawUnsafe(`SET LOCAL ROLE "${roles[role]}"`);
        const [identity] = await tx.$queryRaw<Array<{ name: string }>>`
          SELECT current_user::text AS name
        `;
        expect(identity?.name).toBe(roles[role]);
        return task(tx);
      },
      { timeout: 15_000 },
    );
  }

  function accountData(label: string) {
    return { key: `${prefix}:${label}`, ownerType: 'PLATFORM' as const, currency: 'XTS' };
  }

  function windowData(label: string) {
    return {
      adapterId: 'hsm.stripe.v1',
      mode: 'SANDBOX' as const,
      accountReference: `${prefix}:${label}`,
      currency: 'XTS',
      startsAt: new Date('2026-01-01T00:00:00.000Z'),
      endsAt: new Date('2026-01-02T00:00:00.000Z'),
      cursor: 'synthetic-page-3',
      revision: 3,
      fence: 7,
    };
  }

  function seedHistory() {
    return asRole('migrator', async (tx) => {
      const debit = await tx.ledgerAccount.create({ data: accountData('history-debit') });
      const credit = await tx.ledgerAccount.create({ data: accountData('history-credit') });
      const transaction = await tx.ledgerTransaction.create({
        data: {
          kind: 'STANDARD',
          currency: 'XTS',
          description: 'Synthetic financial identity retention fixture',
          idempotencyKey: `${prefix}_history`,
          requestDigest: 'a'.repeat(64),
          actorSystem: 'test.financial-identity-retention',
        },
      });
      await tx.ledgerEntry.createMany({
        data: [
          { accountId: debit.id, side: 'DEBIT', lineNo: 1 },
          { accountId: credit.id, side: 'CREDIT', lineNo: 2 },
        ].map((line) => ({
          ...line,
          side: line.side as 'DEBIT' | 'CREDIT',
          transactionId: transaction.id,
          amountMinor: 100n,
          currency: 'XTS',
        })),
      });
      await tx.ledgerTransaction.update({
        where: { id: transaction.id },
        data: { status: 'POSTED', postedAt: new Date() },
      });
      const window = await tx.moneyReconciliationWindow.create({ data: windowData('history') });
      await tx.moneyReconciliationObservation.create({
        data: {
          windowId: window.id,
          adapterId: window.adapterId,
          mode: window.mode,
          accountReference: window.accountReference,
          currency: window.currency,
          sourceEventId: 'synthetic-history-event',
          payloadDigest: 'b'.repeat(64),
          observedAt: window.startsAt,
        },
      });
      await tx.moneyReconciliationRun.create({
        data: {
          windowId: window.id,
          state: 'BLOCKED',
          sourceKind: 'PROVIDER_STATEMENT',
          sourceReference: 'synthetic-fixture-only',
          failureCode: 'SYNTHETIC_SOURCE_NOT_ACCEPTED',
          fence: window.fence,
        },
      });
      return {
        debitId: debit.id,
        creditId: credit.id,
        transactionId: transaction.id,
        windowId: window.id,
      };
    });
  }

  async function historySnapshot() {
    return {
      accounts: await prisma.ledgerAccount.findMany({
        where: { id: { in: [historical.debitId, historical.creditId] } },
        orderBy: { id: 'asc' },
      }),
      transaction: await prisma.ledgerTransaction.findUniqueOrThrow({
        where: { id: historical.transactionId },
        include: { entries: { orderBy: { lineNo: 'asc' } } },
      }),
      window: await prisma.moneyReconciliationWindow.findUniqueOrThrow({
        where: { id: historical.windowId },
        include: { observations: { orderBy: { id: 'asc' } }, runs: { orderBy: { id: 'asc' } } },
      }),
    };
  }

  async function applyForwardMigration() {
    const sql = await readFile(
      path.resolve(
        __dirname,
        '../../../../packages/database/prisma/migrations/20261211090000_preserve_financial_identities/migration.sql',
      ),
      'utf8',
    );
    // This migration contains plain CREATE TRIGGER statements, with no function
    // bodies. Prisma's outer transaction executes the file's BEGIN/COMMIT unit.
    const statements = sql
      .replace(/--[^\n]*/gu, '')
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);
    expect(statements.shift()).toBe('BEGIN');
    expect(statements.pop()).toBe('COMMIT');
    await asRole('migrator', async (tx) => {
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
    });
  }

  beforeAll(async () => {
    database = await createIsolatedDatabase('financial_identity');
    prisma = database.prisma;
    for (const role of roleKinds) {
      await prisma.$executeRawUnsafe(
        `CREATE ROLE "${roles[role]}" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`,
      );
      createdRoles.push(roles[role]);
    }
    await prisma.$executeRawUnsafe('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await prisma.$executeRawUnsafe(`GRANT USAGE, CREATE ON SCHEMA public TO "${roles.migrator}"`);
    await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${roles.runtime}"`);
    // The ledger insert trigger runs with the caller's privileges. These
    // isolated roles can reserve a new reference but cannot inspect or
    // alter earlier claims, even when they own the financial tables.
    for (const role of roleKinds) {
      await prisma.$executeRawUnsafe(
        `GRANT INSERT (code) ON public."PublicCodeClaim" TO "${roles[role]}"`,
      );
    }
    for (const table of tables) {
      await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" OWNER TO "${roles.migrator}"`);
      await prisma.$executeRawUnsafe(
        `GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO "${roles.runtime}"`,
      );
    }

    // Reconstruct only this patch's predecessor inside the database just
    // created here. No historical migration text or shared database is edited.
    await asRole('migrator', async (tx) => {
      await tx.$executeRawUnsafe('DROP TRIGGER "LedgerAccount_delete_guard" ON "LedgerAccount"');
      await tx.$executeRawUnsafe(
        'DROP TRIGGER "g3_window_delete_guard" ON "MoneyReconciliationWindow"',
      );
    });
    for (const role of roleKinds) {
      const deleted = await asRole(role, async (tx) => {
        const account = await tx.ledgerAccount.create({ data: accountData(`${role}-before`) });
        const window = await tx.moneyReconciliationWindow.create({
          data: windowData(`${role}-before`),
        });
        return {
          role,
          accounts: await tx.$executeRaw`DELETE FROM "LedgerAccount" WHERE "id" = ${account.id}`,
          windows:
            await tx.$executeRaw`DELETE FROM "MoneyReconciliationWindow" WHERE "id" = ${window.id}`,
        };
      });
      baselineDeletes.push(deleted);
    }
    historical = await seedHistory();
    historyBefore = await historySnapshot();
    await applyForwardMigration();
  });

  afterAll(async () => {
    const errors: unknown[] = [];
    try {
      await database?.dispose();
    } catch (error) {
      errors.push(error);
    }
    if (createdRoles.length) {
      const admin = new PrismaClient();
      try {
        // Only roles successfully created here can be dropped. No DROP OWNED,
        // forced disconnect, trigger disabling or cleanup of shared rows.
        for (const role of createdRoles.reverse()) {
          try {
            await admin.$executeRawUnsafe(`DROP ROLE "${role}"`);
          } catch (error) {
            errors.push(error);
          }
        }
      } finally {
        await admin.$disconnect();
      }
    }
    if (errors.length)
      throw new AggregateError(errors, 'Financial identity fixture cleanup failed.');
  });

  it('reproduces the predecessor DELETE hole and upgrades populated history without rewriting it', async () => {
    expect(baselineDeletes).toEqual([
      { role: 'migrator', accounts: 1, windows: 1 },
      { role: 'runtime', accounts: 1, windows: 1 },
    ]);
    expect(await historySnapshot()).toEqual(historyBefore);
    expect(historyBefore.transaction.status).toBe('POSTED');
    expect(historyBefore.transaction.entries).toHaveLength(2);
    expect(historyBefore.window.observations).toHaveLength(1);
    expect(historyBefore.window.runs).toHaveLength(1);
  });

  describe.each(roleKinds)('%s role', (role) => {
    it('uses a distinct non-superuser role with row DELETE authority', async () => {
      const [authority] = await asRole(
        role,
        (tx) => tx.$queryRaw<
          Array<{
            superuser: boolean;
            createDb: boolean;
            createRole: boolean;
            bypassRls: boolean;
            ownsAccount: boolean;
            canDelete: boolean;
            canTruncate: boolean;
            canReserveCode: boolean;
            canReadOrChangeClaims: boolean;
            canAssumeMigrator: boolean;
          }>
        >`
        SELECT r.rolsuper AS "superuser", r.rolcreatedb AS "createDb",
          r.rolcreaterole AS "createRole", r.rolbypassrls AS "bypassRls",
          c.relowner = r.oid AS "ownsAccount",
          has_table_privilege(current_user, '"LedgerAccount"', 'DELETE') AS "canDelete",
          has_table_privilege(current_user, '"LedgerAccount"', 'TRUNCATE') AS "canTruncate",
          has_column_privilege(current_user, '"PublicCodeClaim"', 'code', 'INSERT') AS "canReserveCode",
          has_table_privilege(current_user, '"PublicCodeClaim"', 'SELECT, UPDATE, DELETE, TRUNCATE') AS "canReadOrChangeClaims",
          pg_has_role(current_user, ${roles.migrator}, 'MEMBER') AS "canAssumeMigrator"
        FROM pg_roles r JOIN pg_class c ON c.oid = '"LedgerAccount"'::regclass
        WHERE r.rolname = current_user
      `,
      );
      expect(authority).toEqual({
        superuser: false,
        createDb: false,
        createRole: false,
        bypassRls: false,
        ownsAccount: role === 'migrator',
        canDelete: true,
        canTruncate: role === 'migrator',
        canReserveCode: true,
        canReadOrChangeClaims: false,
        canAssumeMigrator: role === 'migrator',
      });
    });

    it('can open an unreferenced ledger account but cannot delete or rewrite its identity', async () => {
      const account = await asRole(role, (tx) =>
        tx.ledgerAccount.create({ data: accountData(role) }),
      );
      expect(await prisma.ledgerEntry.count({ where: { accountId: account.id } })).toBe(0);
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        DELETE FROM "LedgerAccount" WHERE "id" = ${account.id}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        UPDATE "LedgerAccount" SET "currency" = 'XXX' WHERE "id" = ${account.id}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      expect(await prisma.ledgerAccount.findUnique({ where: { id: account.id } })).toEqual(account);
      await expect(
        asRole(role, (tx) => tx.ledgerAccount.create({ data: accountData(role) })),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('can create an unreferenced window but cannot delete and recreate its checkpoint', async () => {
      const data = windowData(`${role}-unreferenced`);
      const window = await asRole(role, (tx) => tx.moneyReconciliationWindow.create({ data }));
      expect(await prisma.moneyReconciliationRun.count({ where: { windowId: window.id } })).toBe(0);
      expect(
        await prisma.moneyReconciliationObservation.count({ where: { windowId: window.id } }),
      ).toBe(0);
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        DELETE FROM "MoneyReconciliationWindow" WHERE "id" = ${window.id}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      expect(
        await prisma.moneyReconciliationWindow.findUnique({ where: { id: window.id } }),
      ).toEqual(window);
      await expect(
        asRole(role, (tx) =>
          tx.moneyReconciliationWindow.create({
            data: { ...data, cursor: null, revision: 0, fence: 0 },
          }),
        ),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('advances cursor, revision, lease and fence while preserving scope and monotonicity', async () => {
      const window = await asRole(role, (tx) =>
        tx.moneyReconciliationWindow.create({ data: windowData(`${role}-advance`) }),
      );
      const advanced = await asRole(role, (tx) =>
        tx.moneyReconciliationWindow.update({
          where: { id: window.id },
          data: {
            cursor: 'synthetic-page-4',
            revision: { increment: 1 },
            fence: { increment: 1 },
            leaseOwner: `${role}-fixture-worker`,
            leaseUntil: new Date(Date.now() + 60_000),
          },
        }),
      );
      expect(advanced).toMatchObject({ cursor: 'synthetic-page-4', revision: 4, fence: 8 });
      const released = await asRole(role, (tx) =>
        tx.moneyReconciliationWindow.update({
          where: { id: window.id },
          data: { leaseOwner: null, leaseUntil: null },
        }),
      );
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        UPDATE "MoneyReconciliationWindow" SET "revision" = 0 WHERE "id" = ${window.id}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        UPDATE "MoneyReconciliationWindow" SET "fence" = 0 WHERE "id" = ${window.id}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        UPDATE "MoneyReconciliationWindow" SET "currency" = 'XXX' WHERE "id" = ${window.id}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      expect(
        await prisma.moneyReconciliationWindow.findUnique({ where: { id: window.id } }),
      ).toEqual(released);
    });

    it('retains referenced ledger postings, observations and window history after refused DELETE', async () => {
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        DELETE FROM "LedgerAccount" WHERE "id" = ${historical.debitId}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      await expect(
        asRole(
          role,
          (tx) => tx.$executeRaw`
        DELETE FROM "MoneyReconciliationWindow" WHERE "id" = ${historical.windowId}
      `,
        ),
      ).rejects.toMatchObject({ code: 'P2010', meta: { code: '23001' } });
      expect(await historySnapshot()).toEqual(historyBefore);
    });
  });
});
