import type { WhatsAppOtpContext } from './whatsapp-otp';

const PROVIDERS = ['greenapi', 'meta'] as const;
const OPERATIONS = [
  'configuration',
  'validation',
  'getStateInstance',
  'sendMessage',
  'sendTemplate',
  'messages',
] as const;
const REASONS = [
  'not_configured',
  'invalid_input',
  'provider_unauthorized',
  'provider_forbidden',
  'provider_limit',
  'provider_http_error',
  'sender_unavailable',
  'invalid_response',
  'request_timeout',
  'request_failed',
] as const;
const SENDER_STATES = [
  'authorized',
  'notAuthorized',
  'blocked',
  'starting',
  'suspended',
  'sleepMode',
  'yellowCard',
  'unknown',
] as const;
const ERROR_CODES = ['EAUTH', 'EENVELOPE', 'ETIMEDOUT', 'ECONNECTION'] as const;

export interface WhatsAppFailureDetails {
  provider?: (typeof PROVIDERS)[number];
  operation?: (typeof OPERATIONS)[number];
  reason?: (typeof REASONS)[number];
  httpStatus?: number;
  senderState?: (typeof SENDER_STATES)[number];
}

/** Return the constant from our allowlist, never arbitrary provider text. */
function member<T>(values: readonly T[], value: unknown): T | undefined {
  return values.find((candidate) => candidate === value);
}

export function greenApiSenderState(value: unknown): (typeof SENDER_STATES)[number] {
  return member(SENDER_STATES, value) ?? 'unknown';
}

/** Only controlled diagnostics cross the delivery boundary. Provider error
 * bodies and request URLs can contain recipients, codes and access tokens. */
export class WhatsAppDeliveryError extends Error {
  constructor(
    readonly code: (typeof ERROR_CODES)[number],
    readonly details: WhatsAppFailureDetails = {},
  ) {
    super('WhatsApp authentication delivery failed');
    this.name = 'WhatsAppDeliveryError';
  }
}

/** Failure logs need enough context to distinguish a rejected token from an
 * unlinked sender or a plan limit. Never serialize an Error, details object,
 * raw response, URL or cause. Validate even typed fields at the log boundary. */
export function whatsAppFailureLogFields(error: unknown) {
  if (!(error instanceof WhatsAppDeliveryError)) return {};
  const details = error.details;
  const provider = member(PROVIDERS, details?.provider);
  const operation = member(OPERATIONS, details?.operation);
  const reason = member(REASONS, details?.reason);
  const senderState = member(SENDER_STATES, details?.senderState);
  const errorCode = member(ERROR_CODES, error.code);
  const status = details?.httpStatus;
  const httpStatus =
    typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
      ? status
      : undefined;
  return {
    ...(errorCode && { errorCode }),
    ...(provider && { provider }),
    ...(operation && { providerOperation: operation }),
    ...(reason && { providerReason: reason }),
    ...(httpStatus !== undefined && { providerHttpStatus: httpStatus }),
    ...(senderState && { providerState: senderState }),
  };
}

/** Rendered from a server-owned notification template, never an HTTP body.
 * Linked devices use text. Approved business templates take body and URL. */
export interface WhatsAppNotice {
  text: string;
  body: string;
  url: string | null;
}

export interface WhatsAppAuthTransport {
  isNoticeConfigured(): boolean;
  sendNotice(
    destination: string,
    notice: WhatsAppNotice,
    signal: AbortSignal,
  ): Promise<WhatsAppProviderAcceptance>;
  isConfigured(): boolean;
  sendCode(
    destination: string,
    code: string,
    signal: AbortSignal,
    context?: WhatsAppOtpContext,
  ): Promise<WhatsAppProviderAcceptance>;
}

/** Provider queue acceptance; this is not a recipient delivery receipt. */
export interface WhatsAppProviderAcceptance {
  provider: 'greenapi' | 'meta';
  messageId: string;
}

/** Only a bounded opaque ID may cross into structured operational logs. */
export function isProviderMessageId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._=+/-]{1,512}$/u.test(value);
}

/** All fetch/body failures are replaced, never attached as an error cause:
 * Green API carries its token in the request path, including on GET requests. */
export async function requestWhatsAppJson(
  endpoint: string,
  init: Pick<RequestInit, 'method' | 'headers' | 'body'>,
  signal: AbortSignal,
  statusOverrides: Readonly<Partial<Record<number, WhatsAppDeliveryError['code']>>> = {},
  context: Pick<WhatsAppFailureDetails, 'provider' | 'operation'> = {},
): Promise<unknown> {
  try {
    if (signal.aborted)
      throw new WhatsAppDeliveryError('ETIMEDOUT', { ...context, reason: 'request_timeout' });
    const response = await fetch(endpoint, { ...init, redirect: 'error', signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const override = statusOverrides[response.status];
      const code =
        override ??
        (response.status === 401 || response.status === 403
          ? 'EAUTH'
          : response.status === 429 || response.status >= 500
            ? 'ECONNECTION'
            : 'EENVELOPE');
      throw new WhatsAppDeliveryError(code, {
        ...context,
        httpStatus: response.status,
        reason:
          response.status === 466 && context.provider === 'greenapi'
            ? 'provider_limit'
            : response.status === 401
              ? 'provider_unauthorized'
              : response.status === 403
                ? 'provider_forbidden'
                : 'provider_http_error',
      });
    }
    return await response.json();
  } catch (error) {
    if (error instanceof WhatsAppDeliveryError) throw error;
    const timedOut =
      signal.aborted ||
      (isJsonObject(error) && (error.name === 'TimeoutError' || error.name === 'AbortError'));
    throw new WhatsAppDeliveryError(timedOut ? 'ETIMEDOUT' : 'ECONNECTION', {
      ...context,
      reason: timedOut ? 'request_timeout' : 'request_failed',
    });
  }
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
