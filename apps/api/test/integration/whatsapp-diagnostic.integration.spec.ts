/* eslint-disable @typescript-eslint/no-require-imports -- Operator diagnostic is a CJS entry point. */
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PrismaClient } from '@homeservicemarketplace/database';
import { createIsolatedDatabase, type IsolatedDatabase } from '../support/isolated-database';
import { makeTestSecret } from '../support/test-secrets';

interface AccountReport {
  found: boolean;
  status?: string;
  active?: boolean;
  deleted?: boolean;
  phoneVerified?: boolean;
  emailVerified?: boolean;
  emailIdentityPresent?: boolean;
  temporarilyLocked?: boolean;
  roles?: string[];
  signupAcceptance?: { terms: boolean; privacy: boolean };
  deliveries: Array<{ status: string; template: string; createdAt: string }>;
}
const { inspectAccount } = require('../../../../infra/production/whatsapp-diagnostic.cjs') as {
  inspectAccount(client: unknown, phone: string): Promise<AccountReport>;
};
const suite = process.env.RUN_DB_INTEGRATION === '1' ? describe : describe.skip;
const exec = promisify(execFile);
const script = path.resolve(__dirname, '../../../../infra/production/whatsapp-diagnostic.cjs');
const apiRoot = path.resolve(__dirname, '../..');
jest.setTimeout(90_000);

suite('WhatsApp operator diagnostic (isolated real PostgreSQL)', () => {
  let isolated: IsolatedDatabase | undefined;
  let prisma: PrismaClient;
  let userId: string;
  let databaseUrl: string;
  let forbiddenNetwork: jest.SpyInstance;
  const phone = '+966500000031';
  const termsOnlyPhone = '+966500000032';
  const absentPhone = '+966500000033';
  const privateToken = makeTestSecret('whatsapp-diagnostic-token');
  const privateEnvelope = makeTestSecret('whatsapp-diagnostic-envelope');
  const at = new Date('2026-11-30T10:00:00Z');

  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error('WhatsApp diagnostic integration requires local disposable PostgreSQL.');
    forbiddenNetwork = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('The account diagnostic must not make provider requests.');
    });
    isolated = await createIsolatedDatabase('wa_diagnostic');
    prisma = isolated.prisma;
    const [database] = await prisma.$queryRaw<
      Array<{ name: string }>
    >`SELECT current_database() AS name`;
    target.pathname = `/${database.name}`;
    target.searchParams.set('schema', 'public');
    databaseUrl = target.toString();
    const customer = await prisma.role.create({ data: { name: 'customer' } });
    for (const phoneNumber of [phone, termsOnlyPhone]) {
      const user = await prisma.user.create({
        data: {
          phoneNumber,
          firstName: 'Synthetic private given name',
          lastName: 'Synthetic private family name',
          status: 'PENDING_VERIFICATION',
          userRoles: { create: { roleId: customer.id } },
        },
      });
      await prisma.userLegalAcceptance.createMany({
        data: [
          {
            userId: user.id,
            documentKind: 'TERMS_OF_SERVICE',
            source: 'SIGNUP',
            locale: 'en',
            version: 'fixture-terms-v1',
          },
          {
            userId: user.id,
            documentKind: 'TERMS_OF_SERVICE',
            source: 'SIGNUP',
            locale: 'en',
            version: 'fixture-terms-v2',
          },
          ...(phoneNumber === phone
            ? [
                {
                  userId: user.id,
                  documentKind: 'PRIVACY_NOTICE' as const,
                  source: 'SIGNUP' as const,
                  locale: 'en',
                  version: 'fixture-privacy-v1',
                },
              ]
            : []),
        ],
      });
      if (phoneNumber === phone) userId = user.id;
    }
    await prisma.verificationToken.create({
      data: {
        userId,
        tokenHash: privateToken,
        challengeId: randomUUID(),
        purpose: 'REGISTRATION_OTP',
        deliveryChannel: 'whatsapp',
        deliveryTarget: phone,
        expiresAt: new Date(at.getTime() + 300_000),
      },
    });
    await prisma.emailDelivery.createMany({
      data: Array.from({ length: 10 }, (_, index) => ({
        userId,
        messageKey: randomUUID(),
        category: 'AUTH' as const,
        template: 'auth.registration_otp',
        recipientHash: makeTestSecret('whatsapp-diagnostic-recipient'),
        envelope: Buffer.from(privateEnvelope),
        status: 'ACCEPTED' as const,
        attempts: 1,
        createdAt: new Date(at.getTime() + index * 1000),
        acceptedAt: at,
        expiresAt: new Date(at.getTime() + 300_000),
      })),
    });
  });

  afterAll(async () => {
    forbiddenNetwork?.mockRestore();
    await isolated?.dispose();
  });

  async function snapshot() {
    return {
      users: await prisma.user.findMany({
        include: { userRoles: { include: { role: true } } },
        orderBy: { id: 'asc' },
      }),
      tokens: await prisma.verificationToken.findMany({ orderBy: { id: 'asc' } }),
      deliveries: await prisma.emailDelivery.findMany({ orderBy: { id: 'asc' } }),
      consent: await prisma.userLegalAcceptance.findMany({ orderBy: { id: 'asc' } }),
      sessions: await prisma.session.count(),
      auditEvents: await prisma.auditEvent.count(),
    };
  }

  it('reads actual userRoles and original consent, bounds history, redacts identity, and preserves all state', async () => {
    const before = await snapshot();
    const report = await inspectAccount(prisma, phone);
    expect(report).toMatchObject({
      found: true,
      status: 'PENDING_VERIFICATION',
      active: true,
      deleted: false,
      emailIdentityPresent: false,
      phoneVerified: false,
      emailVerified: false,
      temporarilyLocked: false,
      roles: ['customer'],
      signupAcceptance: { terms: true, privacy: true },
    });
    expect(report.deliveries).toHaveLength(8);
    expect(report.deliveries[0].createdAt).toBe(new Date(at.getTime() + 9000).toISOString());
    expect(report.deliveries[7].createdAt).toBe(new Date(at.getTime() + 2000).toISOString());
    expect(
      report.deliveries.every(
        (row) => row.status === 'ACCEPTED' && row.template === 'auth.registration_otp',
      ),
    ).toBe(true);
    for (const privateValue of [
      phone,
      userId,
      before.users[0].firstName,
      before.users[0].lastName,
      privateToken,
      privateEnvelope,
      before.tokens[0].challengeId!,
      before.deliveries[0].recipientHash,
      before.deliveries[0].messageKey,
      before.consent[0].version,
    ])
      expect(JSON.stringify(report)).not.toContain(privateValue);
    expect(await snapshot()).toEqual(before);
    expect(forbiddenNetwork).not.toHaveBeenCalled();
  });

  it('distinguishes absent identity and missing privacy without altering neighboring accounts', async () => {
    const before = await snapshot();
    expect(await inspectAccount(prisma, absentPhone)).toEqual({ found: false, deliveries: [] });
    expect((await inspectAccount(prisma, termsOnlyPhone)).signupAcceptance).toEqual({
      terms: true,
      privacy: false,
    });
    expect(await snapshot()).toEqual(before);
    expect(forbiddenNetwork).not.toHaveBeenCalled();
  });

  it('PostgreSQL rejects a write before the first account query can run', async () => {
    const client = {
      $transaction: (
        callback: (tx: unknown) => Promise<unknown>,
        options: { isolationLevel: 'RepeatableRead'; maxWait: number; timeout: number },
      ) =>
        prisma.$transaction(
          async (tx) =>
            callback({
              $executeRaw: tx.$executeRaw.bind(tx),
              user: {
                findUnique: async () => {
                  await tx.$executeRaw`UPDATE "User" SET "failedLoginCount" = 999 WHERE id = ${userId}`;
                  throw new Error('A write must never succeed in a diagnostic transaction.');
                },
              },
            }),
          options,
        ),
    };
    const before = await snapshot();
    await expect(inspectAccount(client, phone)).rejects.toMatchObject({
      code: 'P2010',
      meta: { code: '25006' },
    });
    expect(await snapshot()).toEqual(before);
    expect(forbiddenNetwork).not.toHaveBeenCalled();
  });

  it('actual CLI resolves the public database package and runs with DB-only environment', async () => {
    const before = await snapshot();
    const cliEnv: NodeJS.ProcessEnv = {
      ...process.env,
      DATABASE_URL: databaseUrl,
      HSM_AUTH_DIAGNOSTIC_PHONE: phone,
    };
    for (const key of [
      'WHATSAPP_PROVIDER',
      'GREEN_API_URL',
      'GREEN_API_ID_INSTANCE',
      'GREEN_API_TOKEN',
      'HSM_AUTH_DIAGNOSTIC_MESSAGE_ID',
    ])
      delete cliEnv[key];
    const result = await exec(process.execPath, [script, apiRoot], {
      env: cliEnv,
      timeout: 45_000,
    });
    expect(result.stderr).toBe('');
    const report = JSON.parse(result.stdout) as {
      account: AccountReport;
      provider: object;
      readOnly: boolean;
    };
    expect(report.readOnly).toBe(true);
    expect(report.account.found).toBe(true);
    expect(report.account.signupAcceptance).toEqual({ terms: true, privacy: true });
    expect(report.provider).toEqual({ provider: 'none', configured: false, checked: false });
    expect(result.stdout).not.toContain(phone);
    expect(result.stdout).not.toContain(userId);
    expect(await snapshot()).toEqual(before);
  });
});
