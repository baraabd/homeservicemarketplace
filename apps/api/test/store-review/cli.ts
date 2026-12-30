import { assertDatabase, assertTarget, ReviewError } from './isolation';

async function main() {
  const operation = process.argv[2];
  if (
    process.argv.length !== 3 ||
    !['check', 'provision', 'rotate', 'revoke', 'serve'].includes(operation)
  )
    throw new ReviewError('Choose check, provision, rotate, revoke or serve.');
  assertTarget(process.env);
  if (operation === 'check') {
    const { prisma } = await import('@homeservicemarketplace/database');
    try {
      await assertDatabase(prisma);
      console.log('Isolated review database identity verified.');
    } finally {
      await prisma.$disconnect();
    }
  } else if (operation === 'serve') {
    const { startReviewServer } = await import('./server');
    await startReviewServer();
    console.log('Isolated review API ready on loopback.');
  } else if (operation === 'provision' || operation === 'rotate' || operation === 'revoke') {
    const { provision } = await import('./provision');
    console.log(await provision(operation));
  }
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof ReviewError
      ? error.message
      : 'Review command failed. Check isolated database, migrations, service configuration and keys.',
  );
  process.exit(1);
});
