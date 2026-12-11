#!/usr/bin/env node
'use strict';

const { runHosted, reportError } = require('./execution.cjs');
const { json, verifyIdentity, verifySubjects } = require('./run-security.cjs');

// Reuses the accepted R27 read routes. Counts/concurrency/rate are supplied by
// signed authority; historical R27 timings and counts are not approvals.
const ROUTES = Object.freeze([
  ['customer', '/v1/me/requests?limit=20'],
  ['customer', '/v1/me/bookings?limit=20'],
  ['customer', '/v1/me/notifications?limit=20'],
  ['provider', '/v1/provider/available-requests?limit=20'],
  ['provider', '/v1/provider/bids?limit=20'],
  ['provider', '/v1/provider/bookings?limit=20'],
  ['admin', '/v1/admin/users?limit=20'],
]);
async function loadProtocol(execution) {
  await verifyIdentity(execution, 'start');
  await verifySubjects(execution);
  for (const profile of execution.authorization.workload.profiles) {
    await execution.phase(profile.name);
    let next = 0;
    const results = await Promise.allSettled(
      Array.from({ length: profile.concurrency }, async () => {
        while (next < profile.requests) {
          const index = next++;
          const [role, path] = ROUTES[index % ROUTES.length];
          await execution.request({
            id: `load.${profile.name}.${index}`,
            phase: profile.name,
            path,
            role,
            origin: execution.authorization.target.web.origin,
            strict: false,
            check: (response) => {
              const body = json(response);
              return body !== null && typeof body === 'object';
            },
          });
        }
      }),
    );
    // Drain every issued request after a safety stop before signing evidence.
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }
  await verifyIdentity(execution, 'end');
}
if (require.main === module)
  runHosted(process.argv.slice(2), 'LOAD', loadProtocol).catch(reportError);
module.exports = { ROUTES, loadProtocol };
