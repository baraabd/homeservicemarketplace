import { spawn } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';

import { PrismaClient } from '../generated/prisma';
import { initAccessReferences } from './access-reference-init';
import { initializeOnboarding } from './onboarding-init';

// One-shot migrator entry. A successful schema migration is necessary but not
// sufficient for signup: Role/Permission reference rows must also exist before
// the API is promoted. This never invokes the development seed.
async function main(): Promise<void> {
  const status = await new Promise<number>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        require.resolve('prisma/build/index.js'),
        'migrate',
        'deploy',
        '--schema',
        resolvePath(__dirname, '../prisma/schema.prisma'),
      ],
      { stdio: 'inherit' },
    );
    const terminate = () => child.kill('SIGTERM');
    const interrupt = () => child.kill('SIGINT');
    process.once('SIGTERM', terminate);
    process.once('SIGINT', interrupt);
    const cleanup = () => {
      process.off('SIGTERM', terminate);
      process.off('SIGINT', interrupt);
    };
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('exit', (code) => {
      cleanup();
      resolve(code ?? 1);
    });
  });
  if (status !== 0) {
    process.exitCode = status;
    return;
  }

  const db = new PrismaClient({ log: [] });
  try {
    const summary = await initAccessReferences(db, { apply: true });
    console.log(JSON.stringify({ step: 'application-access-references', ...summary }));
    if (summary.blocked) {
      process.exitCode = 1;
      return;
    }
    await initializeOnboarding(db, process.env);
    // The deploy identity owns the tables. The API has neither the migration
    // credentials nor permission to install/remove database protections.
    const owner = process.env.PRIMARY_ADMIN_USER_ID?.trim() || null;
    const [{ state }] = await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
        return tx.$queryRaw<Array<{ state: string }>>`
        SELECT public.install_primary_admin_guard(${owner}::text) AS state
      `;
      },
      { timeout: 15_000 },
    );
    console.log(JSON.stringify({ step: 'primary-admin-protection', state }));
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error(
      'Database deployment failed. Review migration, access, onboarding and the primary administrator ID.',
    );
    process.exitCode = 1;
  });
}
