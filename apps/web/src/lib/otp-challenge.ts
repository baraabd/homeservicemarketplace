import type { AuthOtpChannel, OtpChallengeResponse } from '@homeservicemarketplace/contracts';

// Only retain fields required by the verification step. Never echo a server-supplied recipient.
export function checkedChallenge(
  body: OtpChallengeResponse,
  expected: AuthOtpChannel,
): OtpChallengeResponse {
  if (
    !body ||
    body.otpRequired !== true ||
    !body.challengeId ||
    typeof body.challengeId !== 'string' ||
    body.codeLength !== 6 ||
    (body.channel && body.channel !== expected) ||
    !Number.isSafeInteger(body.expiresInSeconds) ||
    body.expiresInSeconds <= 0 ||
    body.expiresInSeconds > 3600
  ) {
    throw new Error('The verification request could not be confirmed.');
  }
  return {
    otpRequired: true,
    challengeId: body.challengeId,
    codeLength: 6,
    expiresInSeconds: body.expiresInSeconds,
    ...(body.channel && { channel: body.channel }),
  };
}
