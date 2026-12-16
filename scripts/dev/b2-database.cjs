'use strict';

const { randomBytes } = require('node:crypto');
const { checkLocalMigration, DatabaseProblem } = require('./local-migration.cjs');

async function readVersionTable(client) {
  try {
    await client.b2ObjectVersion.findUnique({
      where: { keyHash: randomBytes(32).toString('hex') },
    });
    return true;
  } catch (error) {
    if (error?.code === 'P2021') return false;
    if (error?.code === 'P2022')
      throw new DatabaseProblem(
        'PostgreSQL P2022. B2ObjectVersion columns differ from the Prisma schema. Check migration history.',
      );
    throw error;
  }
}

function checkDatabase(client, settings, options) {
  return checkLocalMigration(
    client,
    settings,
    {
      migration: '20261213180000_b2_object_version',
      probe: readVersionTable,
      label: 'B2ObjectVersion',
      code: 'P2021',
      command: 'pnpm b2:migrate',
    },
    options,
  );
}

module.exports = { checkDatabase, DatabaseProblem };
