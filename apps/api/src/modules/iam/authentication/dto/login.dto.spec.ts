import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto } from './login.dto';
import { contactIdentity } from '../helpers/contact-identity';

const validationOptions = { whitelist: true, forbidNonWhitelisted: true };

describe('identifier-only login', () => {
  it.each([{ phoneNumber: '+963944123456' }, { email: 'Ada@Example.com' }])(
    'accepts a single canonical contact',
    async (input) => {
      await expect(validate(plainToInstance(LoginDto, input), validationOptions)).resolves.toEqual(
        [],
      );
    },
  );

  it.each([
    {},
    { phoneNumber: null },
    { email: 'a@b.test', extra: 'untrusted' },
    { email: 'bad' },
    { phoneNumber: '0501234567' },
    { phoneNumber: '+966 501234567' },
    { phoneNumber: '+1234567890123456' },
  ])('rejects malformed or unexpected input', async (input) => {
    expect(await validate(plainToInstance(LoginDto, input), validationOptions)).not.toEqual([]);
  });

  it('rejects ambiguous contact and canonicalizes email before charging the budget', () => {
    expect(() =>
      contactIdentity({ email: 'ada@example.test', phoneNumber: '+963944123456' }),
    ).toThrow();
    expect(contactIdentity({ email: 'Ada@Example.TEST' })).toEqual({
      channel: 'email',
      destination: 'ada@example.test',
    });
  });
});
