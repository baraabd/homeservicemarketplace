'use strict';

const { createHash } = require('node:crypto');
const { basename } = require('node:path');

// The review workflow runs serially. Reserve a fresh inbox for each real UI
// sign-in, separately from the admin session used to inspect queue state.
const REVIEW_MAILBOXES = Object.freeze(
  Array.from({ length: 24 }, (_, i) => `review-${i}@admin-otp.example.test`),
);

function hostedAdminJob(env) {
  if (
    env.CI === 'true' &&
    env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    ['admin-review-real-api', 'phase5-real-api'].includes(env.GITHUB_JOB)
  )
    return env.GITHUB_JOB;
  return undefined;
}

// Phase 5 starts independent Playwright processes, all at worker index zero.
// Share only the basename with the seed script, never the checkout path.
function phase5AdminEmail(file) {
  const tag = createHash('sha256').update(basename(file)).digest('hex').slice(0, 16);
  return `phase5-${tag}@admin-otp.example.test`;
}

module.exports = { REVIEW_MAILBOXES, hostedAdminJob, phase5AdminEmail };
