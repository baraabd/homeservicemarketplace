import { envSchema } from './env.schema';

const baseline = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/disposable',
  JWT_ACCESS_SECRET: 'test_test_test_test_test_test_test_1234',
};

describe('optional request intake AI configuration', () => {
  it('keeps guided intake available without inventing provider credentials', () => {
    const config = envSchema.parse(baseline);
    expect(config.REQUEST_INTAKE_AI_ENABLED).toBe(true);
    expect(config.OPENAI_API_KEY).toBeUndefined();
    expect(config.OPENAI_MODEL).toBeUndefined();
    expect(config.REQUEST_INTAKE_AI_TIMEOUT_MS).toBe(8000);
  });

  it('treats blank copied environment settings as absent', () => {
    const config = envSchema.parse({ ...baseline, OPENAI_API_KEY: ' ', OPENAI_MODEL: '\t' });
    expect(config.OPENAI_API_KEY).toBeUndefined();
    expect(config.OPENAI_MODEL).toBeUndefined();
  });

  it('honors explicit disable and normalizes server-only provider settings', () => {
    const config = envSchema.parse({
      ...baseline,
      REQUEST_INTAKE_AI_ENABLED: 'false',
      OPENAI_API_KEY: ' isolated-test-placeholder ',
      OPENAI_MODEL: ' configured-model ',
      REQUEST_INTAKE_AI_TIMEOUT_MS: '500',
    });
    expect(config.REQUEST_INTAKE_AI_ENABLED).toBe(false);
    expect(config.OPENAI_API_KEY).toBe('isolated-test-placeholder');
    expect(config.OPENAI_MODEL).toBe('configured-model');
    expect(config.REQUEST_INTAKE_AI_TIMEOUT_MS).toBe(500);
  });

  it('rejects invalid provider model identifiers', () => {
    for (const model of ['model?secret=invalid', 'model\ninjected', 'x'.repeat(201)]) {
      expect(envSchema.safeParse({ ...baseline, OPENAI_MODEL: model }).success).toBe(false);
    }
  });

  it.each([499, 20001, 8000.5])('rejects an unbounded or fractional timeout %s', (timeout) => {
    expect(
      envSchema.safeParse({ ...baseline, REQUEST_INTAKE_AI_TIMEOUT_MS: timeout }).success,
    ).toBe(false);
  });
});
