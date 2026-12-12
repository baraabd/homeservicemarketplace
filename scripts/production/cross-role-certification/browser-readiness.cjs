'use strict';

const { stripVTControlCharacters } = require('node:util');

const ACTORS = new Set(['provider', 'seeker', 'outsider', 'payer', 'admin', 'recorder']);
const ROUTES = new Set([
  'LOGIN',
  'SELECT',
  'PROVIDER_MY_PLAN',
  'PROVIDER_HOME',
  'SEEKER_HOME',
  'ADMIN_HOME',
  'ADMIN_PROVIDER_REVIEW',
  'PROVIDER_ONBOARDING',
  'OTHER',
]);
const OPERATIONS = new Set([
  'DOCUMENT',
  'AUTH_SESSION',
  'AUTH_ME',
  'AUTH_VERIFY_OTP',
  'PROVIDER_MY_PLAN',
  'PROVIDER_SUBSCRIPTIONS',
  'PROVIDER_REVIEW',
  'PROVIDER_APPROVAL',
]);
const CAPTURES = new Set(['AVAILABLE', 'CLOSED', 'UNAVAILABLE']);
const PHASES = new Set(['STARTED', 'RESPONDED', 'FAILED']);
const READY_STATES = new Set(['loading', 'interactive', 'complete']);
const UI_FLAGS = [
  'myPlanStatus',
  'reviewWorkspace',
  'recordedDecision',
  'approvalDialog',
  'otpInput',
  'loginEmail',
];

/** Only primary Playwright navigation errors yield a fixed classification. */
function safeNavigationFailure(error) {
  const raw = error?.message;
  if (typeof raw !== 'string' || raw.length > 64 * 1024) return undefined;
  const message = stripVTControlCharacters(raw);
  const match = /^page\.(reload|goto): /u.exec(message);
  if (!match) return undefined;
  let kind = 'OTHER';
  if (error?.name === 'TimeoutError' || /\bTimeout [0-9]{1,9}ms exceeded\b/u.test(message))
    kind = 'TIMEOUT';
  else if (
    message.includes('Target page, context or browser has been closed') ||
    message.includes('Page closed')
  )
    kind = 'CLOSED';
  else if (
    message.includes('net::ERR_ABORTED') ||
    message.includes('NS_BINDING_ABORTED') ||
    message.includes('Navigation interrupted by another one') ||
    message.includes('is interrupted by another navigation') ||
    message.includes('Load request cancelled')
  )
    kind = 'ABORTED';
  return { operation: match[1] === 'reload' ? 'RELOAD' : 'GOTO', kind };
}

/** Reconstruct every retained value; raw annotations and unknown fields never escape. */
function safeReadinessDetails(annotations) {
  if (!Array.isArray(annotations)) return undefined;
  const raw = annotations
    .slice(-24)
    .filter((item) => item?.type === 'r35-readiness')
    .at(-1)?.description;
  if (typeof raw !== 'string' || raw.length > 12 * 1024) return undefined;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value?.pages) || value.pages.length < 1 || value.pages.length > 6)
    return undefined;
  const seen = new Set();
  const pages = [];
  for (const page of value.pages) {
    if (
      !page ||
      !ACTORS.has(page.actor) ||
      seen.has(page.actor) ||
      !ROUTES.has(page.route) ||
      !CAPTURES.has(page.capture) ||
      !Array.isArray(page.requests) ||
      page.requests.length > 12
    )
      return undefined;
    seen.add(page.actor);
    const requests = [];
    for (const request of page.requests) {
      if (!request || !OPERATIONS.has(request.operation) || !PHASES.has(request.phase))
        return undefined;
      if (
        request.phase === 'RESPONDED'
          ? !Number.isInteger(request.status) || request.status < 100 || request.status > 599
          : request.status !== undefined
      )
        return undefined;
      requests.push({
        operation: request.operation,
        phase: request.phase,
        ...(request.phase === 'RESPONDED' ? { status: request.status } : {}),
      });
    }
    let ui;
    if (page.capture === 'AVAILABLE') {
      if (
        !page.ui ||
        !READY_STATES.has(page.ui.readyState) ||
        !UI_FLAGS.every((flag) => typeof page.ui[flag] === 'boolean')
      )
        return undefined;
      ui = {
        readyState: page.ui.readyState,
        ...Object.fromEntries(UI_FLAGS.map((flag) => [flag, page.ui[flag]])),
      };
    }
    pages.push({
      actor: page.actor,
      route: page.route,
      capture: page.capture,
      requests,
      ...(ui ? { ui } : {}),
    });
  }
  return { pages };
}

module.exports = { safeNavigationFailure, safeReadinessDetails };
