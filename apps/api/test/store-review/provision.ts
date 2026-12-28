import { PrismaClient, seedWithTx, type PrismaTx } from '@homeservicemarketplace/database';
import { PasswordService } from '../../src/modules/iam/authentication/services/password.service';
import { lockAuthAccount } from '../../src/infrastructure/persistence/iam/auth-account-lock';
import {
  assertActive,
  assertDatabase,
  assertTarget,
  codeCipher,
  customer,
  loginKey,
  marker,
  readLoginCode,
  reviewers,
  ReviewError,
  type Reviewer,
} from './isolation';
import { createJourneys, providerId } from './journeys';

type Operation = 'provision' | 'rotate' | 'revoke';
type Credential = { person: Reviewer; password: string; code: string };

function inputs(): Credential[] {
  const values = reviewers.map((person) => {
    const prefix = person === customer ? 'STORE_REVIEW_CUSTOMER' : 'STORE_REVIEW_PROFESSIONAL';
    const password = process.env[prefix + '_PASSWORD'];
    const code = process.env[prefix + '_CODE'];
    if (!password || !/^[!-~]{20,128}$/.test(password) || !code || !/^\d{6}$/.test(code))
      throw new ReviewError('Supply two random 20–128 character passwords and six-digit codes.');
    return { person, password, code };
  });
  if (values[0].password === values[1].password || values[0].code === values[1].code)
    throw new ReviewError('Use distinct credentials for each reviewer.');
  return values;
}

async function applyCredential(tx: PrismaTx, input: Credential, create: boolean) {
  const { person, password, code } = input;
  const passwords = new PasswordService();
  const key = loginKey(person);
  const sealed = codeCipher().seal(key, { to: person.email, vars: code });
  const auth = { passwordHash: await passwords.hash(password), passwordUpdatedAt: new Date() };
  if (create) {
    const { roles, ...identity } = person;
    await tx.user.create({
      data: {
        ...identity,
        ...auth,
        emailVerifiedAt: new Date(),
        status: 'ACTIVE',
        userRoles: { create: roles.map((name) => ({ role: { connect: { name } } })) },
      },
    });
  } else {
    const user = await tx.user.findUniqueOrThrow({ where: { id: person.id } });
    if (
      (await passwords.verify(user.passwordHash, password)) ||
      (await readLoginCode(tx, person)) === code
    )
      throw new ReviewError('Rotation needs a new password and code for both accounts.');
    await tx.user.update({
      where: { id: person.id },
      data: { ...auth, lockedUntil: null, failedLoginCount: 0 },
    });
  }
  const value = sealed.toString('base64');
  await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

async function apply(tx: PrismaTx, operation: Operation) {
  await assertDatabase(tx);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(724125262)`;
  const state = await tx.platformSetting.findUnique({ where: { key: marker } });
  if (operation === 'provision') {
    if (state) {
      await assertActive(tx);
      return 'Already provisioned. Credentials and activity preserved.';
    }
    if (
      (await tx.user.count()) ||
      (await tx.providerProfile.count()) ||
      (await tx.serviceCategory.count()) ||
      (await tx.platformSetting.count())
    )
      throw new ReviewError('Start from a newly migrated empty review database.');
    await seedWithTx(tx, 'access-only');
    for (const input of inputs()) await applyCredential(tx, input, true);
    await createJourneys(tx);
    await tx.platformSetting.create({ data: { key: marker, value: 'active' } });
    return 'Review accounts and service journeys created.';
  }
  if (operation === 'revoke' && state?.value === 'revoked') return 'Already revoked.';
  if (state?.value !== 'active') throw new ReviewError('No active review database.');
  const userId = { in: reviewers.map(({ id }) => id) };
  const now = new Date();
  for (const person of reviewers) await lockAuthAccount(tx, person.id);
  await tx.verificationToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
  await tx.pushDevice.deleteMany({ where: { userId } });
  if (operation === 'rotate') {
    await assertActive(tx);
    for (const input of inputs()) await applyCredential(tx, input, false);
    return 'Both credentials rotated and all prior sessions revoked.';
  }
  // Emergency revocation must still work if a key was lost or an account was deleted.
  await tx.user.updateMany({
    where: { id: userId },
    data: { isActive: false, passwordHash: null },
  });
  await tx.providerWorkAccessGrant.updateMany({
    where: { providerProfileId: providerId, revokedAt: null },
    data: { status: 'REVOKED', revokedAt: now, revokedReason: 'STORE_REVIEW_ENDED' },
  });
  await tx.platformSetting.deleteMany({ where: { key: { in: reviewers.map(loginKey) } } });
  await tx.platformSetting.update({ where: { key: marker }, data: { value: 'revoked' } });
  return 'Review accounts, challenges, work access and sessions revoked.';
}

export async function provision(operation: Operation) {
  const url = assertTarget(process.env);
  const db = new PrismaClient({ datasources: { db: { url } }, log: [] });
  try {
    return await db.$transaction((tx) => apply(tx, operation), { timeout: 20_000 });
  } finally {
    await db.$disconnect();
  }
}
