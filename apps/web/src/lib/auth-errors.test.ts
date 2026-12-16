import { describe, it, expect } from 'vitest';
import { AxiosError } from 'axios';
import { extractAuthError, loginErrorMessage, otpErrorMessage } from './auth-errors';
import { resetPasswordErrorMessage } from './password-recovery-errors';
import { registrationErrorMessage } from './registration-errors';

// Build an axios-style error envelope.
function axiosErr(
  status: number,
  body: { error?: { code?: string; message?: string } } = {},
): unknown {
  return { response: { status, data: body } };
}

describe('extractAuthError', () => {
  it('pulls stable code + status out of an axios error envelope', () => {
    const e = axiosErr(401, { error: { code: 'AUTH_INVALID_CREDENTIALS' } });
    expect(extractAuthError(e)).toEqual({ code: 'AUTH_INVALID_CREDENTIALS', status: 401 });
  });

  it('returns { code: null, status: null } for unknown shapes', () => {
    expect(extractAuthError(new Error('boom'))).toEqual({ code: null, status: null });
    expect(extractAuthError(undefined)).toEqual({ code: null, status: null });
  });
});

describe('loginErrorMessage', () => {
  // Regression: this is the exact scenario the bug report described.
  // The server emitted message="Unauthorized Exception" (NestJS class-name
  // derivation leaking through the exception filter). The UI MUST translate
  // from the stable code and never display the raw message.
  it('never displays the raw backend message — maps from code instead', () => {
    const e = axiosErr(401, {
      error: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Unauthorized Exception' },
    });
    const msg = loginErrorMessage(e);
    expect(msg).not.toBe('Unauthorized Exception');
    expect(msg).not.toContain('Exception');
    expect(msg).toBe('Incorrect email or password.');
  });

  it('AUTH_ACCOUNT_LOCKED — tells the user to wait or reset (covers login-after-lockout flow)', () => {
    const e = axiosErr(401, { error: { code: 'AUTH_ACCOUNT_LOCKED' } });
    const msg = loginErrorMessage(e);
    expect(msg.toLowerCase()).toContain('locked');
    expect(msg.toLowerCase()).toMatch(/reset|try again/);
    expect(msg).not.toContain('Exception');
  });

  it('AUTH_ACCOUNT_UNVERIFIED — tells the user to verify their email', () => {
    const e = axiosErr(403, { error: { code: 'AUTH_ACCOUNT_UNVERIFIED' } });
    expect(loginErrorMessage(e).toLowerCase()).toContain('verify');
  });

  it('localizes Arabic login refusals without displaying server messages', () => {
    const codes = [
      'AUTH_INVALID_CREDENTIALS',
      'AUTH_ACCOUNT_LOCKED',
      'AUTH_ACCOUNT_SUSPENDED',
      'AUTH_ACCOUNT_UNVERIFIED',
      'AUTH_TECHNICAL_LOGIN_REQUIRED',
      'VALIDATION_ERROR',
      'RATE_LIMITED',
      'UNKNOWN',
    ];
    for (const code of codes) {
      const error = axiosErr(403, { error: { code, message: 'private-server-detail' } });
      expect(loginErrorMessage(error, 'ar')).toMatch(/[\u0600-\u06ff]/);
      expect(loginErrorMessage(error, 'ar')).not.toMatch(/[A-Za-z]/);
    }
    for (const error of [axiosErr(429), axiosErr(503), new Error('private-network-detail')]) {
      expect(loginErrorMessage(error, 'ar')).toMatch(/[\u0600-\u06ff]/);
      expect(loginErrorMessage(error, 'ar')).not.toMatch(/[A-Za-z]/);
    }
  });

  it('AUTH_ACCOUNT_SUSPENDED — tells the user the account is suspended', () => {
    const e = axiosErr(403, { error: { code: 'AUTH_ACCOUNT_SUSPENDED' } });
    expect(loginErrorMessage(e).toLowerCase()).toContain('suspended');
  });

  it('RATE_LIMITED — tells the user to wait', () => {
    const e = axiosErr(429, { error: { code: 'RATE_LIMITED' } });
    expect(loginErrorMessage(e).toLowerCase()).toMatch(/too many|wait/);
  });

  it('unknown code on a 401 still says "incorrect email or password" (not a leak)', () => {
    const e = axiosErr(401, { error: { code: 'NEW_CODE_NOT_IN_MAP' } });
    expect(loginErrorMessage(e)).toBe('Incorrect email or password.');
  });

  it.each(['en', 'ar'] as const)(
    'distinguishes a service refusal from a transport failure in %s for both channels',
    (lang) => {
      const serviceError = axiosErr(503, {
        error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'private-service-detail' },
      });
      const networkError = new AxiosError('private-network-detail', 'ERR_NETWORK');
      for (const channel of ['email', 'whatsapp'] as const) {
        expect(loginErrorMessage(serviceError, lang, channel)).toBe(
          lang === 'ar'
            ? 'خدمة تسجيل الدخول غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.'
            : 'The sign-in service is temporarily unavailable. Please try again shortly.',
        );
        expect(loginErrorMessage(networkError, lang, channel)).toBe(
          lang === 'ar'
            ? 'تعذّر الاتصال بالخادم. حاول مجددًا.'
            : "We couldn't reach the server. Please try again.",
        );
        expect(loginErrorMessage(new Error('private-response-detail'), lang, channel)).toBe(
          lang === 'ar'
            ? 'تعذّر تسجيل الدخول. حاول مجددًا.'
            : "Couldn't sign in. Please try again.",
        );
      }
    },
  );

  it('does not blame credentials when a 5xx response carries a conflicting error code', () => {
    expect(loginErrorMessage(axiosErr(500, { error: { code: 'AUTH_INVALID_CREDENTIALS' } }))).toBe(
      'The sign-in service is temporarily unavailable. Please try again shortly.',
    );
  });

  it('no scenario — even a backend mistake — emits "Unauthorized Exception"', () => {
    // Fuzz a handful of code/status/message combos; the UI copy must never
    // contain the framework class name.
    const fixtures = [
      axiosErr(401, { error: { message: 'Unauthorized Exception' } }),
      axiosErr(403, { error: { message: 'Forbidden Exception' } }),
      axiosErr(400, { error: { message: 'Bad Request Exception' } }),
      axiosErr(500, { error: { message: 'Internal Server Error Exception' } }),
      axiosErr(401, {
        error: { code: 'AUTH_INVALID_CREDENTIALS', message: 'Unauthorized Exception' },
      }),
    ];
    for (const f of fixtures) {
      const msg = loginErrorMessage(f);
      expect(msg).not.toMatch(/Exception/);
    }
  });
});

describe('registrationErrorMessage', () => {
  it.each(['en', 'ar'] as const)(
    'localizes server, transport and validation failures without leaking details in %s',
    (lang) => {
      const serviceError = axiosErr(503, {
        error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'private-database-detail' },
      });
      const networkError = new AxiosError('private-network-detail', 'ERR_NETWORK');
      expect(registrationErrorMessage(serviceError, lang)).toBe(
        lang === 'ar'
          ? 'خدمة إنشاء الحساب غير متاحة مؤقتًا. يرجى إعادة المحاولة بعد قليل.'
          : 'The registration service is temporarily unavailable. Please try again shortly.',
      );
      expect(registrationErrorMessage(networkError, lang)).toBe(
        lang === 'ar'
          ? 'تعذّر الاتصال بالخادم. حاول مجددًا.'
          : "We couldn't reach the server. Please try again.",
      );
      expect(
        registrationErrorMessage(axiosErr(400, { error: { code: 'VALIDATION_ERROR' } }), lang),
      ).toBe(
        lang === 'ar'
          ? 'تحقق من بيانات الحساب ثم حاول مجددًا.'
          : 'Please check your account details and try again.',
      );
      expect(registrationErrorMessage(axiosErr(429), lang)).toBe(
        lang === 'ar'
          ? 'طلبات كثيرة. انتظر قليلًا قبل المحاولة مجددًا.'
          : 'Too many requests. Please wait before trying again.',
      );
      expect(registrationErrorMessage(new Error('private-response-detail'), lang)).toBe(
        lang === 'ar'
          ? 'تعذّر تأكيد التسجيل. حاول مجددًا.'
          : 'Registration could not be confirmed. Please try again.',
      );
    },
  );
});

describe('otpErrorMessage', () => {
  it.each(['en', 'ar'] as const)(
    'resend explains expired and unusable challenges in %s',
    (lang) => {
      for (const code of ['AUTH_OTP_EXPIRED', 'AUTH_OTP_INVALID', 'AUTH_OTP_LOCKED']) {
        const msg = otpErrorMessage(
          axiosErr(400, { error: { code, message: 'private-detail' } }),
          'resend',
          lang,
        );
        expect(msg).toContain(lang === 'ar' ? 'خيار الاستعادة' : 'recovery option');
        expect(msg).not.toContain('private-detail');
        if (lang === 'ar') expect(msg).not.toMatch(/[A-Za-z]/);
      }
    },
  );

  it.each(['en', 'ar'] as const)(
    'resend-limit copy keeps the most recent code usable in %s',
    (lang) => {
      const msg = otpErrorMessage(
        axiosErr(403, { error: { code: 'AUTH_OTP_RESEND_EXCEEDED' } }),
        'resend',
        lang,
      );
      expect(msg).toContain(lang === 'ar' ? 'أحدث رمز' : 'most recent code');
    },
  );

  it('verify: AUTH_OTP_LOCKED', () => {
    const msg = otpErrorMessage(axiosErr(400, { error: { code: 'AUTH_OTP_LOCKED' } }), 'verify');
    expect(msg.toLowerCase()).toContain('too many');
  });

  it('verify: AUTH_OTP_EXPIRED', () => {
    const msg = otpErrorMessage(axiosErr(400, { error: { code: 'AUTH_OTP_EXPIRED' } }), 'verify');
    expect(msg.toLowerCase()).toContain('expired');
  });

  it('verify: unknown code → generic "Incorrect code"', () => {
    const msg = otpErrorMessage(axiosErr(400, {}), 'verify');
    expect(msg.toLowerCase()).toContain('incorrect code');
  });

  it('resend: AUTH_OTP_RESEND_EXCEEDED', () => {
    const msg = otpErrorMessage(
      axiosErr(400, { error: { code: 'AUTH_OTP_RESEND_EXCEEDED' } }),
      'resend',
    );
    expect(msg.toLowerCase()).toContain('resend limit');
  });
});

describe('resetPasswordErrorMessage', () => {
  it('400 / AUTH_INVALID_CREDENTIALS — explains the link is invalid or expired', () => {
    const msg = resetPasswordErrorMessage(
      axiosErr(400, { error: { code: 'AUTH_INVALID_CREDENTIALS' } }),
    );
    expect(msg.toLowerCase()).toMatch(/invalid|expired/);
  });

  it('other failures — generic retry copy', () => {
    expect(resetPasswordErrorMessage(axiosErr(503))).toMatch(/something went wrong/i);
  });
});
