import { validateEnv } from './env.validation';
import { brandedSender } from './mail.config';

const base = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/db',
  JWT_ACCESS_SECRET: 'test-mail-configuration-only'.padEnd(44, 'x'),
};
describe('outgoing mail identity', () => {
  it('brands the existing mailbox and keeps configured display names', () => {
    expect(brandedSender('noreply@example.test')).toBe('بأمرك | BAmrak <noreply@example.test>');
    const named = 'Support <help@mail.example.test>';
    expect(brandedSender(named)).toBe(named);
    expect(
      validateEnv({ ...base, SMTP_FROM: named, SMTP_REPLY_TO: ' help@example.test ' })
        .SMTP_REPLY_TO,
    ).toBe('help@example.test');
  });

  it('treats blank optional deployment variables as absent', () => {
    const env = validateEnv({ ...base, SMTP_REPLY_TO: ' ', RESEND_WEBHOOK_SECRET: '' });
    expect(env.SMTP_REPLY_TO).toBeUndefined();
    expect(env.RESEND_WEBHOOK_SECRET).toBeUndefined();
  });

  it.each([
    'a@example.test, b@example.test',
    'a@example.test\r\nBcc: other@example.test',
    'bad',
    'x <a@example.test> <b@example.test>',
  ])('rejects malformed or multiple senders and replies (%p)', (address) => {
    for (const field of ['SMTP_FROM', 'SMTP_REPLY_TO']) {
      expect(() => validateEnv({ ...base, [field]: address })).toThrow(field);
    }
  });

  it('enables native webhooks only with the Resend relay and credentials', () => {
    const secret = 'whsec_' + Buffer.alloc(24, 1).toString('base64');
    const config = {
      ...base,
      SMTP_HOST: 'smtp.resend.com',
      SMTP_USER: 'resend',
      SMTP_PASS: 'dummy',
      RESEND_WEBHOOK_SECRET: secret,
    };
    expect(validateEnv(config).RESEND_WEBHOOK_SECRET).toBe(secret);
    for (const override of [
      { SMTP_HOST: 'smtp.resend.com.unrelated.test' },
      { SMTP_PASS: '' },
      { RESEND_WEBHOOK_SECRET: 'invalid' },
    ]) {
      expect(() => validateEnv({ ...config, ...override })).toThrow('RESEND_WEBHOOK_SECRET');
    }
  });
});
