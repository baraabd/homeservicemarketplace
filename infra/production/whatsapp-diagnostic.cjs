#!/usr/bin/env node
'use strict';

// Explicit operator invocation only. No public route, sends, account writes,
// OTP consumption, provider-setting changes or automatic startup invocation.
const path = require('node:path');
const { createRequire } = require('node:module');

const PHONE = /^\+[1-9][0-9]{6,14}$/u;
const MESSAGE_ID = /^[A-Za-z0-9._:=+-]{1,512}$/u;
const MAX_JSON_BYTES = 64 * 1024;
const SENDER_STATES = new Set([
  'authorized',
  'notAuthorized',
  'blocked',
  'starting',
  'suspended',
  'sleepMode',
  'yellowCard',
]);
const MESSAGE_STATES = new Set(['pending', 'sent', 'delivered', 'read', 'yellowCard', 'failed']);
const ACCOUNT_STATES = new Set([
  'ACTIVE',
  'PENDING_VERIFICATION',
  'LOCKED',
  'SUSPENDED',
  'DELETED',
]);
const DELIVERY_STATES = new Set([
  'QUEUED',
  'SENDING',
  'ACCEPTED',
  'DELIVERED',
  'BOUNCED',
  'COMPLAINED',
  'SUPPRESSED',
  'FAILED',
  'EXPIRED',
]);
const AUTH_TEMPLATES = new Set([
  'auth.registration_otp',
  'auth.login_otp',
  'auth.password_reset_otp',
]);
const ERROR_CLASSES = new Set([
  'transient',
  'permanent',
  'config',
  'suppressed',
  'expired',
  'undecryptable',
]);

function greenOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      /^(?:[0-9]+\.)?api\.green-?api\.com$/u.test(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function readInput(env) {
  const phone = (env.HSM_AUTH_DIAGNOSTIC_PHONE ?? '').trim();
  const messageId = (env.HSM_AUTH_DIAGNOSTIC_MESSAGE_ID ?? '').trim();
  if (!PHONE.test(phone)) throw new Error('INVALID_DIAGNOSTIC_PHONE');
  if (messageId && !MESSAGE_ID.test(messageId)) throw new Error('INVALID_DIAGNOSTIC_MESSAGE_ID');
  return { phone, messageId };
}

function dateOrNull(value) {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

async function inspectAccount(client, phone) {
  if (!PHONE.test(phone)) throw new Error('INVALID_DIAGNOSTIC_PHONE');
  return client.$transaction(
    async (tx) => {
      // First transaction commands, before any data query. PostgreSQL itself
      // rejects accidental writes, including from a future query refactor.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;
      const user = await tx.user.findUnique({
        where: { phoneNumber: phone },
        select: {
          id: true,
          status: true,
          isActive: true,
          deletedAt: true,
          email: true,
          phoneVerifiedAt: true,
          emailVerifiedAt: true,
          lockedUntil: true,
          userRoles: { select: { role: { select: { name: true, deletedAt: true } } } },
        },
      });
      if (!user) return { found: false, deliveries: [] };
      // Two indexed LIMIT 1 queries avoid returning the historical consent
      // records or mistaking multiple versions of terms for both policy kinds.
      const acceptance = async (documentKind) =>
        Boolean(
          await tx.userLegalAcceptance.findFirst({
            where: { userId: user.id, documentKind, source: 'SIGNUP' },
            select: { documentKind: true },
          }),
        );
      const signupAcceptance = {
        terms: await acceptance('TERMS_OF_SERVICE'),
        privacy: await acceptance('PRIVACY_NOTICE'),
      };
      const deliveries = await tx.emailDelivery.findMany({
        where: { userId: user.id, category: 'AUTH' },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          status: true,
          template: true,
          attempts: true,
          createdAt: true,
          acceptedAt: true,
          lastErrorClass: true,
        },
      });
      return {
        found: true,
        status: ACCOUNT_STATES.has(user.status) ? user.status : 'OTHER',
        active: user.isActive === true,
        deleted: Boolean(user.deletedAt),
        emailIdentityPresent: Boolean(user.email),
        phoneVerified: Boolean(user.phoneVerifiedAt),
        emailVerified: Boolean(user.emailVerifiedAt),
        temporarilyLocked: Boolean(user.lockedUntil && user.lockedUntil.getTime() > Date.now()),
        roles: user.userRoles
          .filter((entry) => !entry.role.deletedAt)
          .map((entry) =>
            ['customer', 'provider', 'admin'].includes(entry.role.name) ? entry.role.name : 'OTHER',
          ),
        signupAcceptance,
        // AUTH rows can include email. They are not WhatsApp delivery receipts.
        deliveries: deliveries.map((row) => ({
          status: DELIVERY_STATES.has(row.status) ? row.status : 'OTHER',
          template: AUTH_TEMPLATES.has(row.template) ? row.template : 'OTHER_AUTH',
          attempts: Number.isSafeInteger(row.attempts) && row.attempts >= 0 ? row.attempts : null,
          createdAt: dateOrNull(row.createdAt),
          acceptedAt: dateOrNull(row.acceptedAt),
          errorClass: ERROR_CLASSES.has(row.lastErrorClass) ? row.lastErrorClass : null,
        })),
      };
    },
    { isolationLevel: 'RepeatableRead', maxWait: 5000, timeout: 5000 },
  );
}

async function boundedJson(response) {
  if (Number(response.headers.get('content-length')) > MAX_JSON_BYTES) {
    await response.body?.cancel();
    throw new Error('PROVIDER_RESPONSE_INVALID');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('PROVIDER_RESPONSE_INVALID');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) throw new Error('PROVIDER_RESPONSE_INVALID');
      chunks.push(Buffer.from(value));
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new Error('PROVIDER_RESPONSE_INVALID');
  } finally {
    reader.releaseLock();
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new Error('PROVIDER_RESPONSE_INVALID');
  return body;
}

async function inspectProvider(env, input, fetchImpl) {
  input = readInput({
    HSM_AUTH_DIAGNOSTIC_PHONE: input.phone,
    HSM_AUTH_DIAGNOSTIC_MESSAGE_ID: input.messageId,
  });
  const provider = env.WHATSAPP_PROVIDER;
  if (provider === 'meta')
    return { provider: 'meta', checked: false, reason: 'UNSUPPORTED_DIAGNOSTIC_PROVIDER' };
  const origin = greenOrigin(env.GREEN_API_URL);
  const instance = (env.GREEN_API_ID_INSTANCE ?? '').trim();
  const token = (env.GREEN_API_TOKEN ?? '').trim();
  if (
    provider !== 'greenapi' ||
    !origin ||
    !/^[0-9]{5,32}$/u.test(instance) ||
    !/^[A-Za-z0-9_-]{1,4096}$/u.test(token)
  ) {
    return {
      provider: provider === 'greenapi' ? 'greenapi' : 'none',
      configured: false,
      checked: false,
    };
  }
  const request = async (method, body) => {
    try {
      const response = await fetchImpl(`${origin}/waInstance${instance}/${method}/${token}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        ...(body && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return { failure: 'PROVIDER_HTTP_ERROR', httpStatus: response.status };
      }
      return { body: await boundedJson(response) };
    } catch {
      // The exception/URL/body may contain credentials, contact data or OTP.
      return { failure: 'PROVIDER_REQUEST_FAILED' };
    }
  };
  const state = await request('getStateInstance');
  const report = {
    provider: 'greenapi',
    configured: true,
    checked: true,
    senderState: SENDER_STATES.has(state.body?.stateInstance)
      ? state.body.stateInstance
      : 'unknown',
    ...(state.failure && {
      failure: state.failure,
      ...(state.httpStatus && { httpStatus: state.httpStatus }),
    }),
  };
  if (!input.messageId) return report;
  // Journal query only. Never mark read, send, change settings or return text.
  const message = await request('getMessage', {
    chatId: `${input.phone.slice(1)}@c.us`,
    idMessage: input.messageId,
  });
  const matched = Boolean(
    message.body?.type === 'outgoing' &&
    message.body?.idMessage === input.messageId &&
    message.body?.chatId === `${input.phone.slice(1)}@c.us`,
  );
  const status =
    matched && MESSAGE_STATES.has(message.body.statusMessage)
      ? message.body.statusMessage
      : 'unknown';
  return {
    ...report,
    message: {
      matched,
      status,
      deliveryConfirmed: status === 'delivered' || status === 'read',
      ...(message.failure && {
        failure: message.failure,
        ...(message.httpStatus && { httpStatus: message.httpStatus }),
      }),
    },
  };
}

async function runDiagnostic({
  apiRoot,
  env = process.env,
  clientFactory,
  fetchImpl = globalThis.fetch,
}) {
  let client;
  try {
    const input = readInput(env);
    const create =
      clientFactory ??
      (() => {
        const fromApi = createRequire(path.join(apiRoot, 'package.json'));
        const { PrismaClient } = fromApi('@homeservicemarketplace/database');
        return new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } }, log: [] });
      });
    client = create();
    const account = await inspectAccount(client, input.phone).catch(() => ({
      error: 'ACCOUNT_READ_FAILED',
    }));
    const provider = await inspectProvider(env, input, fetchImpl);
    return {
      event: 'auth.delivery.diagnostic',
      readOnly: true,
      schemaVersion: 1,
      account,
      provider,
    };
  } catch {
    return {
      event: 'auth.delivery.diagnostic',
      readOnly: true,
      error: 'DIAGNOSTIC_INPUT_OR_RUNTIME_ERROR',
    };
  } finally {
    if (client) {
      try {
        await client.$disconnect();
      } catch {
        // Connection shutdown failures can include driver URLs or credentials.
      }
    }
  }
}

if (require.main === module) {
  if (process.argv.length !== 3) {
    console.error('Usage: node whatsapp-diagnostic.cjs built-api-root');
    process.exitCode = 1;
  } else {
    // Includes connection initialization and disconnect, not just SQL/HTTP.
    const deadline = setTimeout(() => {
      console.error(
        JSON.stringify({
          event: 'auth.delivery.diagnostic',
          readOnly: true,
          error: 'DIAGNOSTIC_TIMEOUT',
        }),
      );
      process.exit(1);
    }, 40_000);
    deadline.unref();
    void runDiagnostic({ apiRoot: path.resolve(process.argv[2]) }).then((report) => {
      clearTimeout(deadline);
      console.log(JSON.stringify(report));
      if (report.error || report.account?.error) process.exitCode = 1;
    });
  }
}

module.exports = { readInput, greenOrigin, inspectAccount, inspectProvider, runDiagnostic };
