import { Prisma, PrismaClient } from '../generated/prisma';
import { TECHNICAL_SYSTEM_ROLE } from './access-reference-data';

const ROLES = ['admin', TECHNICAL_SYSTEM_ROLE.name] as const;
type OperatorRole = (typeof ROLES)[number];

export interface InitialOperatorOptions {
  email: string;
  apply: boolean;
  confirmUserId?: string;
}

export function parseInitialOperatorArgs(
  argv: string[],
  env: NodeJS.ProcessEnv,
): InitialOperatorOptions {
  const validForm =
    (argv.length === 2 || argv.length === 5) &&
    argv[0] === '--email' &&
    (argv.length === 2 || (argv[2] === '--apply' && argv[3] === '--confirm-user-id'));
  const invalid = 'Use --email EMAIL [--apply --confirm-user-id USER_ID].';
  const rawEmail = argv[1];
  // Bound input before normalization. Use deterministic scans rather than
  // a backtracking regular expression over an operator-controlled argument.
  if (!validForm || !rawEmail || rawEmail.length > 320) {
    throw new Error(invalid);
  }
  const email = rawEmail.trim().toLowerCase();
  const at = email.indexOf('@');
  const domain = email.slice(at + 1);
  if (
    email.length > 254 ||
    at < 1 ||
    at > 64 ||
    at !== email.lastIndexOf('@') ||
    domain.indexOf('.') <= 0 ||
    domain.endsWith('.') ||
    [...email].some((char) => char.trim() === '')
  ) {
    throw new Error(invalid);
  }
  const apply = argv.length === 5;
  const confirmUserId = argv[4];
  if (
    apply &&
    (env.ALLOW_INITIAL_OPERATOR_GRANT !== 'true' ||
      !confirmUserId ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(confirmUserId))
  ) {
    throw new Error('Apply requires explicit operator approval and the preview user ID.');
  }
  return { email, apply, ...(apply ? { confirmUserId } : {}) };
}

/** Out-of-band bootstrap only. No account creation, provider approval, or HTTP endpoint.
 * A second administrator always requires the standard independently reviewed workflow.
 */
export async function grantInitialOperator(
  db: PrismaClient,
  options: InitialOperatorOptions,
) {
  return db.$transaction((tx) => grantInitialOperatorWithTx(tx, options), {
    isolationLevel: 'ReadCommitted',
    maxWait: 5_000,
    timeout: 15_000,
  });
}

export async function grantInitialOperatorWithTx(
  tx: Prisma.TransactionClient,
  options: InitialOperatorOptions,
) {
  const { email, apply, confirmUserId } = options;
  if (apply && !confirmUserId) throw new Error('Apply requires the preview user ID.');
  if (apply) {
    await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
    // Same floor as the API's administrator demotion/standing operations.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin_users:active_admin_floor'))`;
  } else {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  }
  const candidate = await tx.user.findUnique({ where: { email }, select: { id: true } });
  if (!candidate || (apply && candidate.id !== confirmUserId)) {
    throw new Error('Account not found or changed since preview.');
  }
  if (apply) {
    // Match the authentication row lock. Serialize role-definition/assignment
    // writes too, including legacy operator grants that do not use the floor.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${candidate.id} FOR UPDATE`;
    await tx.$executeRaw`LOCK TABLE "Role", "RolePermission", "UserRole" IN SHARE ROW EXCLUSIVE MODE`;
  }
  const user = await tx.user.findUnique({
    where: { id: candidate.id },
    select: {
      id: true,
      email: true,
      emailVerifiedAt: true,
      status: true,
      isActive: true,
      deletedAt: true,
      lockedUntil: true,
    },
  });
  if (
    !user ||
    user.email !== email ||
    !user.emailVerifiedAt ||
    user.status !== 'ACTIVE' ||
    !user.isActive ||
    user.deletedAt ||
    (user.lockedUntil && user.lockedUntil > new Date())
  ) {
    throw new Error('Account must be active, email-verified, and unlocked.');
  }

  const definitions = await tx.role.findMany({
    where: { name: { in: [...ROLES] }, isSystem: true, deletedAt: null },
    select: { id: true, name: true, _count: { select: { rolePermissions: true } } },
  });
  const admin = definitions.find((role) => role.name === 'admin');
  const technical = definitions.find((role) => role.name === TECHNICAL_SYSTEM_ROLE.name);
  if (!admin || !technical || technical._count.rolePermissions !== 0) {
    throw new Error('Required canonical roles unavailable or technical role has permissions.');
  }
  // Conservative: even inactive/archived other administrator memberships block
  // bootstrap. Do not repair roles or promote a second account implicitly.
  const others = await tx.userRole.count({
    where: { roleId: admin.id, userId: { not: user.id } },
  });
  if (others !== 0) {
    throw new Error('Another administrator exists; use independent role review.');
  }

  const memberships = await tx.userRole.findMany({
    where: { userId: user.id },
    select: { roleId: true },
  });
  const present = new Set(memberships.map((row) => row.roleId));
  const missing = ROLES.filter((name) => !present.has(name === 'admin' ? admin.id : technical.id));
  const summary = {
    mode: apply ? 'apply' : 'preview',
    userId: user.id,
    rolesToGrant: [...missing] as OperatorRole[],
    rolesAlreadyPresent: ROLES.filter((name) => !missing.includes(name)),
    revokedSessionCount: 0,
  };
  if (!apply || missing.length === 0) return summary;

  for (const roleName of missing) {
    await tx.userRole.create({
      data: { userId: user.id, roleId: roleName === 'admin' ? admin.id : technical.id },
    });
  }
  const { count } = await tx.session.updateMany({
    where: { userId: user.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  for (const roleName of missing) {
    await tx.auditEvent.create({
      data: {
        userId: user.id,
        type: 'ROLE_ASSIGNED',
        metadata: {
          roleName,
          targetUserId: user.id,
          actorSystem: 'operator-cli:initial-operator',
          revokedSessionCount: count,
        },
      },
    });
  }
  return { ...summary, revokedSessionCount: count };
}

async function main(): Promise<void> {
  const options = parseInitialOperatorArgs(process.argv.slice(2), process.env);
  const db = new PrismaClient({ log: [] });
  try {
    console.log(JSON.stringify(await grantInitialOperator(db, options)));
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    // Database exceptions may include connection details. Never echo them.
    console.error('Initial operator grant refused or failed. Check eligibility, approval and database access.');
    process.exitCode = 1;
  });
}
