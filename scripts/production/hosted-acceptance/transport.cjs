'use strict';

const https = require('node:https');
const tls = require('node:tls');
const dns = require('node:dns/promises');
const { X509Certificate } = require('node:crypto');
const { insist, canonical, publicIpv4, validateOrigin, digest } = require('./authorize-target.cjs');

const MAX_HEADER_BYTES = 8192;
// Every new request reserves this overhead PLUS the full permitted body before
// traffic. This is a conservative HTTP + TLS allowance, not a packet capture.
const CONNECTION_ALLOWANCE = 65536;
const DEFAULT_SECURE_CONTEXT = tls.createSecureContext({
  ca: tls.rootCertificates,
  minVersion: 'TLSv1.2',
});
const FIXED_PATHS = new Set([
  '/health/live',
  '/health/ready',
  '/build-info.json',
  '/',
  '/login',
  '/metrics',
  '/v1/auth/me',
  '/v1/auth/logout',
  '/v1/admin/users?limit=20',
  '/v1/money/operations/summary',
  '/v1/me/requests?limit=20',
  '/v1/me/bookings?limit=20',
  '/v1/me/notifications?limit=20',
  '/v1/provider/available-requests?limit=20',
  '/v1/provider/bids?limit=20',
  '/v1/provider/bookings?limit=20',
]);
function allowedPath(path, authorization) {
  return (
    FIXED_PATHS.has(path) ||
    (authorization.workload.privateDocument &&
      path === `/v1/verification/documents/${authorization.workload.privateDocument.id}/content`)
  );
}
function validateSpec(spec, authorization) {
  insist(
    spec && ['api', 'web'].includes(spec.service) && allowedPath(spec.path, authorization),
    'UNAPPROVED_ROUTE',
  );
  insist(
    spec.method === 'GET' ||
      (spec.method === 'POST' &&
        spec.service === 'api' &&
        spec.path === '/v1/auth/logout' &&
        authorization.suite === 'SECURITY'),
    'UNAPPROVED_METHOD',
  );
  insist(!spec.body && !spec.url && !spec.port, 'ARBITRARY_TRANSPORT_INPUT');
  const headers = spec.headers ?? {};
  insist(
    Object.keys(headers).every((key) => ['cookie', 'origin', 'x-client-kind'].includes(key)),
    'UNAPPROVED_HEADER',
  );
  for (const [key, value] of Object.entries(headers))
    insist(
      typeof value === 'string' &&
        value.length <= (key === 'cookie' ? 4096 : 300) &&
        /^[\x20-\x7e]*$/u.test(value),
      'INVALID_HEADER',
    );
  if (spec.service === 'web') insist(!headers.cookie, 'CREDENTIALS_TO_WEB_FORBIDDEN');
  if (headers.origin)
    insist(
      [authorization.target.web.origin, 'null', 'https://r37-unapproved.invalid'].includes(
        headers.origin,
      ),
      'UNAPPROVED_ORIGIN_HEADER',
    );
  if (headers['x-client-kind'])
    insist(headers['x-client-kind'] === 'web', 'UNAPPROVED_CLIENT_KIND');
}

async function pinAddress(service, signal, resolve = dns.resolve4) {
  const host = validateOrigin(service.origin).hostname;
  // Node's DNS promise is not itself abortable. Racing it bounds the caller;
  // no HTTP connection is ever created from a late DNS answer.
  const answers = await new Promise((resolvePromise, reject) => {
    const abort = () => reject(new Error('R37_REQUEST_ABORTED'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve()
      .then(() => resolve(host))
      .then(resolvePromise, () => reject(new Error('R37_DNS_FAILED')))
      .finally(() => signal.removeEventListener('abort', abort));
  });
  insist(
    Array.isArray(answers) &&
      answers.length > 0 &&
      answers.length <= 4 &&
      answers.every(publicIpv4),
    'DNS_UNSAFE_ADDRESS',
  );
  insist(
    canonical([...new Set(answers)].sort()) === canonical([...service.addresses].sort()),
    'DNS_PIN_CHANGED',
  );
  return { host, address: answers[0] };
}

function requestHttps(
  { host, address, path, method, headers, signal, maxResponseBytes, onBytes },
  options = {},
) {
  // Production always uses the defaults. The low-level test seam is used only
  // by disposable local TLS tests; there is no CLI switch, env or URL override.
  // TLS trust is an explicit secure context, never raw file data or an open
  // request-options bag. HTTP request data cannot replace CA/identity checks.
  insist(
    options &&
      typeof options === 'object' &&
      !Array.isArray(options) &&
      Object.keys(options).every((key) => ['port', 'secureContext'].includes(key)),
    'UNAPPROVED_TLS_OPTION',
  );
  const { port = 443, secureContext = DEFAULT_SECURE_CONTEXT } = options;
  insist(Number.isInteger(port) && port >= 1 && port <= 65535, 'UNAPPROVED_TLS_OPTION');
  insist(secureContext instanceof tls.SecureContext, 'INVALID_TLS_CONTEXT');
  return new Promise((resolve, reject) => {
    let response,
      settled = false,
      responseBytes = 0;
    const finishError = (code) => {
      if (settled) return;
      settled = true;
      response?.destroy();
      req.destroy();
      reject(new Error(`R37_${code}`));
    };
    const req = https.request(
      {
        hostname: address,
        port,
        servername: host,
        path,
        method,
        agent: false,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        maxHeaderSize: MAX_HEADER_BYTES,
        checkServerIdentity: (_hostname, certificate) => tls.checkServerIdentity(host, certificate),
        signal,
        secureContext,
        headers: {
          host,
          accept: '*/*',
          'accept-encoding': 'identity',
          connection: 'close',
          'user-agent': 'HSM-R37/1',
          ...headers,
        },
      },
      (res) => {
        response = res;
        try {
          insist(
            res.socket.authorized === true &&
              ['TLSv1.2', 'TLSv1.3'].includes(res.socket.getProtocol()),
            'TLS_IDENTITY',
          );
          const remote = res.socket.remoteAddress?.replace(/^::ffff:/u, '');
          insist(remote === address, 'CONNECTED_ADDRESS_MISMATCH');
          insist(
            Number.isInteger(res.statusCode) && res.statusCode >= 100 && res.statusCode <= 599,
            'INVALID_HTTP_STATUS',
          );
          insist(!(res.statusCode >= 300 && res.statusCode < 400), 'REDIRECT_REFUSED');
          insist(
            !res.headers['content-encoding'] || res.headers['content-encoding'] === 'identity',
            'ENCODING_REFUSED',
          );
          const length = res.headers['content-length'];
          insist(
            length === undefined ||
              (/^\d+$/u.test(length) &&
                Number.isSafeInteger(Number(length)) &&
                Number(length) <= maxResponseBytes),
            'RESPONSE_TOO_LARGE',
          );
          const certificate = new X509Certificate(res.socket.getPeerCertificate().raw);
          const peerKeySha256 = digest(
            certificate.publicKey.export({ type: 'spki', format: 'der' }),
          );
          const protocol = res.socket.getProtocol();
          const chunks = [];
          res.on('data', (chunk) => {
            if (settled) return;
            responseBytes += chunk.length;
            try {
              insist(responseBytes <= maxResponseBytes, 'RESPONSE_TOO_LARGE');
              onBytes?.(chunk.length);
              chunks.push(chunk);
            } catch {
              finishError('RESPONSE_TOO_LARGE');
            }
          });
          res.on('aborted', () => finishError('RESPONSE_INTERRUPTED'));
          res.on('error', () => finishError('RESPONSE_INTERRUPTED'));
          res.on('end', () => {
            if (settled) return;
            settled = true;
            const body = Buffer.concat(chunks);
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body,
              responseBytes,
              bodySha256: digest(body),
              address,
              tls: protocol,
              peerKeySha256,
            });
          });
        } catch (error) {
          finishError(error.message.replace(/^R37_/u, ''));
        }
      },
    );
    req.on('error', () => finishError(signal.aborted ? 'REQUEST_ABORTED' : 'HTTPS_FAILED'));
    req.end();
  });
}

function createPinnedTransport(authorization) {
  insist(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0', 'TLS_VERIFICATION_DISABLED');
  return async (spec, signal) => {
    validateSpec(spec, authorization);
    const pinned = await pinAddress(authorization.target[spec.service], signal);
    return requestHttps({
      ...pinned,
      path: spec.path,
      method: spec.method,
      headers: spec.headers,
      signal,
      maxResponseBytes: authorization.budgets.maxResponseBytes,
    });
  };
}

module.exports = {
  MAX_HEADER_BYTES,
  CONNECTION_ALLOWANCE,
  validateSpec,
  pinAddress,
  requestHttps,
  createPinnedTransport,
};
