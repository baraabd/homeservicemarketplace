import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { VerifyOtpDto } from './verify-otp.dto';
import { PhoneEnrollmentDto, EmailEnrollmentDto } from './phone-auth.dto';

const validationOptions = { whitelist: true, forbidNonWhitelisted: true };

describe('phone authentication DTO boundaries', () => {
  it('accepts canonical international phone numbers', async () => {
    const input = plainToInstance(PhoneEnrollmentDto, { phoneNumber: '+966501234567' });
    await expect(validate(input, validationOptions)).resolves.toEqual([]);
  });

  it.each([
    undefined,
    null,
    966501234567,
    '0501234567',
    '+0966501234567',
    '+966 50 123 4567',
    '+1234567890123456',
  ])(
    'rejects noncanonical phone input %p before database or delivery work',
    async (phoneNumber) => {
      const errors = await validate(
        plainToInstance(PhoneEnrollmentDto, { phoneNumber }),
        validationOptions,
      );
      expect(errors.some((error) => error.property === 'phoneNumber')).toBe(true);
    },
  );

  it('accepts a new contact without an extra credential or user identifier', async () => {
    await expect(
      validate(
        plainToInstance(EmailEnrollmentDto, { email: 'ada@example.test' }),
        validationOptions,
      ),
    ).resolves.toEqual([]);
    expect(
      await validate(
        plainToInstance(EmailEnrollmentDto, { email: 'ada@example.test', userId: 'other-user' }),
        validationOptions,
      ),
    ).not.toEqual([]);
  });

  it('accepts only a challenge and exactly six digits', async () => {
    const valid = {
      challengeId: 'challenge-identifier-long',
      code: '123456',
    };
    await expect(
      validate(plainToInstance(VerifyOtpDto, valid), validationOptions),
    ).resolves.toEqual([]);
    for (const malformed of [
      { ...valid, challengeId: 'short' },
      { ...valid, code: '12345' },
      { ...valid, code: '12a456' },
      { ...valid, userId: 'other-user' },
    ]) {
      expect(
        await validate(plainToInstance(VerifyOtpDto, malformed), validationOptions),
      ).not.toEqual([]);
    }
  });
});
