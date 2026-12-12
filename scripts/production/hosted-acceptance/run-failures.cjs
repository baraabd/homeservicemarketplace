#!/usr/bin/env node
'use strict';

const { insist } = require('./authorize-target.cjs');
const { runHosted, reportError } = require('./execution.cjs');
const { json, readiness, verifyIdentity, verifySubjects } = require('./run-security.cjs');

async function failureProtocol(execution) {
  const { failure } = execution.authorization.workload;
  let degradationObserved = false,
    recoveryObserved = false;
  const observe = () =>
    execution.observeFailure({
      dependency: failure.dependency,
      degradationObserved,
      recoveryObserved,
    });
  observe();
  await verifyIdentity(execution, 'start');
  await verifySubjects(execution);
  // These are actual, bounded HTTP observations around an independently
  // operated fault window. No Railway/Docker endpoint or fault command is
  // invented, called, or accepted from input. Even observed recovery cannot
  // attest that an approved fault was injected or that durable effects agree.
  for (const phase of ['before', 'during', 'after']) {
    await execution.phase(phase);
    for (let index = 0; index < failure.samplesPerPhase; index++) {
      await execution.request({
        id: `failure.${phase}.${index}.live`,
        phase,
        path: '/health/live',
        check: (response) => {
          const body = json(response);
          return (
            body?.status === 'ok' && body.sourceSha === execution.authorization.release.sourceSha
          );
        },
      });
      await execution.request({
        id: `failure.${phase}.${index}.ready`,
        phase,
        path: '/health/ready',
        expected: phase === 'during' ? [200, 503] : [200],
        check: (response) => {
          if (
            !readiness(response, {
              degradedDependency: phase === 'during' ? failure.dependency : null,
            })
          )
            return false;
          const body = json(response);
          if (
            phase === 'during' &&
            body.dependencies.some(
              (item) => item.name === failure.dependency && item.status === 'down',
            )
          )
            degradationObserved = true;
          if (phase === 'after' && body.ready && degradationObserved) recoveryObserved = true;
          observe();
          return true;
        },
      });
      if (index + 1 < failure.samplesPerPhase) await execution.wait(failure.intervalMs);
    }
  }
  insist(degradationObserved && recoveryObserved, 'EXPECTED_DEGRADATION_AND_RECOVERY_NOT_OBSERVED');
  await verifyIdentity(execution, 'end');
}
if (require.main === module)
  runHosted(process.argv.slice(2), 'FAILURE_OBSERVATION', failureProtocol).catch(reportError);
module.exports = { failureProtocol };
