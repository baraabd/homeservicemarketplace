'use strict';

function validCiDatabaseTarget(raw, { allowBoundedPool = false } = {}) {
  let database;
  try {
    database = new URL(raw ?? 'invalid:');
  } catch {
    return false;
  }
  // Jest's shared setup adds these two fixed resource bounds before a test
  // fixture loads. Neither parameter changes the server, database or schema.
  // The launcher still accepts no query at all, and the fixture admits only
  // this exact pair, once each; routing and arbitrary Prisma options stay out.
  const parameters = [...database.searchParams.entries()];
  const boundedPool =
    allowBoundedPool &&
    parameters.length === 2 &&
    database.searchParams.getAll('connection_limit').length === 1 &&
    database.searchParams.get('connection_limit') === '5' &&
    database.searchParams.getAll('pool_timeout').length === 1 &&
    database.searchParams.get('pool_timeout') === '20';
  return (
    database.protocol === 'postgresql:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) &&
    database.pathname === '/r35_ci_admin' &&
    Boolean(database.username) &&
    Boolean(database.password) &&
    /^[1-9][0-9]{0,4}$/u.test(database.port) &&
    Number(database.port) <= 65535 &&
    (!database.search || boundedPool) &&
    !database.hash
  );
}

module.exports = { validCiDatabaseTarget };
