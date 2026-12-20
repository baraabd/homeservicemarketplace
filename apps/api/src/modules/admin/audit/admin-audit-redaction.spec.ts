import { redactSensitive } from './admin-audit-redaction';

describe('redactSensitive', () => {
  it('redacts password / token / secret / jwt / apikey / cookie / database_url keys', () => {
    const out = redactSensitive({
      passwordHash: 'h',
      refreshToken: 'r',
      accessToken: 'a',
      JWT_SECRET: 's',
      DATABASE_URL: 'u',
      stripeSecretKey: 'k',
      apiKey: 'k',
      cookie: 'c',
      safeField: 'visible',
    });
    expect(out).toEqual({
      passwordHash: '<redacted>',
      refreshToken: '<redacted>',
      accessToken: '<redacted>',
      JWT_SECRET: '<redacted>',
      DATABASE_URL: '<redacted>',
      stripeSecretKey: '<redacted>',
      apiKey: '<redacted>',
      cookie: '<redacted>',
      safeField: 'visible',
    });
  });

  it('redacts case-insensitively', () => {
    expect(redactSensitive({ Password: 'x', JwT: 'y' })).toEqual({
      Password: '<redacted>',
      JwT: '<redacted>',
    });
  });

  it('walks nested objects', () => {
    const out = redactSensitive({
      level1: {
        level2: {
          previousValue: { password: 'h' },
          newValue: { password: 'h2' },
        },
      },
      ok: { value: 'visible' },
    });
    expect(out).toEqual({
      level1: {
        level2: { previousValue: { password: '<redacted>' }, newValue: { password: '<redacted>' } },
      },
      ok: { value: 'visible' },
    });
  });

  it('walks arrays', () => {
    const out = redactSensitive([{ token: 't' }, { ok: 'v' }]);
    expect(out).toEqual([{ token: '<redacted>' }, { ok: 'v' }]);
  });

  it('covers storage key variants, signed links and primitive strings in nested arrays', () => {
    const data = {
      storage_key: 'private',
      'private-key': 'sensitive',
      signed_url: 'private',
      attempts: [['Bearer abc', 'https://example.test/a?X-Amz-Signature=example', 'ok']],
    };
    expect(redactSensitive(data)).toEqual({
      storage_key: '<redacted>',
      'private-key': '<redacted>',
      signed_url: '<redacted>',
      attempts: [['<redacted>', '<redacted>', 'ok']],
    });
    expect(data.storage_key).toBe('private');
  });

  it('passes through primitives unchanged', () => {
    expect(redactSensitive(42)).toBe(42);
    expect(redactSensitive('hello')).toBe('hello');
    expect(redactSensitive(null)).toBeNull();
    expect(redactSensitive(undefined)).toBeUndefined();
  });

  it('redacts long strings whose value contains a sensitive marker', () => {
    const out = redactSensitive({
      authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.foo.bar',
      shortSafe: 'Bearer',
    });
    expect((out as Record<string, string>).authorization).toBe('<redacted>');
    expect((out as Record<string, string>).shortSafe).toBe('Bearer');
  });
});
