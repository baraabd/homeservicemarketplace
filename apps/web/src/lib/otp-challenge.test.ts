import { expect, it } from 'vitest';
import { checkedChallenge } from './otp-challenge';

const issued = {
  otpRequired: true,
  challengeId: 'private-challenge',
  channel: 'email',
  expiresInSeconds: 300,
  codeLength: 6,
} as const;

it('retains only the verification fields, excluding contact and extra response data', () => {
  const unexpected = {
    ...issued,
    maskedDestination: 'name@example.test',
    message: 'private',
    code: '193472',
  };
  expect(checkedChallenge(unexpected, 'email')).toStrictEqual(issued);
});

it.each([
  { channel: 'whatsapp' as const },
  { challengeId: '' },
  { codeLength: 4 },
  { expiresInSeconds: -1 },
  { expiresInSeconds: 0 },
  { expiresInSeconds: Infinity },
  { expiresInSeconds: 1.1 },
  { expiresInSeconds: 3601 },
])('rejects invalid OTP challenge metadata safely', (fields) => {
  expect(() => checkedChallenge({ ...issued, ...fields }, 'email')).toThrow(
    'The verification request could not be confirmed.',
  );
});
