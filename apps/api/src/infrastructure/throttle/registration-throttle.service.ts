import { Injectable, Logger } from '@nestjs/common';

import { AppConfigService } from '../../config/app-config.service';
import { AppError } from '../../shared/errors/app-error';
import { RateLimitStore } from './rate-limit.store';

import { otpBudgetIdentity } from './otp-budget-identity';

// Login, registration and contact enrollment share the same two independent
// Redis limits. Either the normalized E.164/email address or the client IP
// can block the request. The bucket names remain stable across replicas.
// Validated identifiers are charged before any account or provider lookup.
@Injectable()
export class RegistrationThrottleService {
  private readonly logger = new Logger(RegistrationThrottleService.name);

  constructor(
    private readonly store: RateLimitStore,
    private readonly config: AppConfigService,
  ) {}

  async assertWithinBudget(params: { ipAddress: string; email: string }): Promise<void> {
    const limit = this.config.get('AUTH_REGISTER_THROTTLE_LIMIT');
    const windowMs = this.config.get('AUTH_REGISTER_THROTTLE_TTL_SECONDS') * 1000;

    const ipIdentity = normalizeIp(params.ipAddress);
    const emailIdentity = normalizeEmailIdentity(params.email);

    // Charge both buckets. They are evaluated together (not short-circuited)
    // so an attacker cannot learn which dimension tripped by timing the
    // response or by observing that only one counter advanced.
    const [byIp, byEmail] = await Promise.all([
      this.store.consume({
        bucket: 'auth:register:ip',
        identity: otpBudgetIdentity(ipIdentity),
        limit,
        windowMs,
      }),
      this.store.consume({
        bucket: 'auth:register:email',
        identity: otpBudgetIdentity(emailIdentity),
        limit,
        windowMs,
      }),
    ]);

    const blocked = [byIp, byEmail].filter((d) => d.isBlocked);
    if (blocked.length === 0) return;

    const retryAfter = Math.max(...blocked.map((d) => d.secondsUntilBlockExpires));
    // Log the decision, never the email — it is user PII and the whole point
    // of the anti-enumeration work is that registration attempts do not leak
    // which addresses were tried.
    this.logger.warn({
      msg: 'auth.register.throttled',
      byIp: byIp.isBlocked,
      byEmail: byEmail.isBlocked,
      limit,
      retryAfterSeconds: retryAfter,
    });
    throw new RegistrationThrottledError(retryAfter);
  }
}

// Carries the Retry-After value to the controller, which sets the header. A
// dedicated class (rather than a bare AppError) lets the controller recognise
// it without string-matching a code.
export class RegistrationThrottledError extends AppError {
  constructor(public readonly retryAfterSeconds: number) {
    super('RATE_LIMITED', 'Too many verification requests. Please try again later.', 429);
  }
}

// Normalise so casing / surrounding whitespace cannot mint a fresh bucket.
// This MUST match the normalisation the registration service applies to the
// stored email, or the limiter and the uniqueness check would disagree about
// what "the same account" means.
export function normalizeEmailIdentity(raw: string): string {
  return (raw ?? '').trim().toLowerCase();
}

// IPv6-mapped IPv4 (`::ffff:203.0.113.5`) and the bare form must not be two
// different buckets.
export function normalizeIp(raw: string): string {
  const value = (raw ?? '').trim().toLowerCase();
  if (value.startsWith('::ffff:')) return value.slice('::ffff:'.length);
  return value || 'unknown';
}
