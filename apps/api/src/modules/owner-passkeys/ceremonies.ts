import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { OwnerPasskey } from '@homeservicemarketplace/database';
import { z } from 'zod';
import { CEREMONY_MS, userHandle } from './passkey-context';

type Site = { origin: string; rpID: string };
const keyRef = ({ credentialId }: OwnerPasskey) => ({ id: credentialId });
const common = { timeout: CEREMONY_MS };
export function registrationOptions(site: Site, userId: string, keys: OwnerPasskey[]) {
  return generateRegistrationOptions({
    ...common,
    rpID: site.rpID,
    rpName: 'BAmrak',
    userID: new Uint8Array(userHandle(userId)),
    userName: 'BAmrak administrator',
    userDisplayName: 'BAmrak administrator',
    attestationType: 'none',
    excludeCredentials: keys.map(keyRef),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
}

export function authenticationOptions(site: Site, keys: OwnerPasskey[]) {
  return generateAuthenticationOptions({
    ...common,
    rpID: site.rpID,
    userVerification: 'required',
    allowCredentials: keys.map(keyRef),
  });
}

const base64 = z.string().regex(/^[A-Za-z0-9_-]+$/u);
const credential = z
  .object({
    type: z.literal('public-key'),
    id: base64.max(1400),
    rawId: base64.max(1400),
    response: z.object({ clientDataJSON: base64.max(8192) }).passthrough(),
    clientExtensionResults: z.object({}).passthrough(),
  })
  .passthrough();
export const proofInput = z.strictObject({
  challengeId: z.string().min(1).max(128),
  response: z.unknown(),
});
export const registerInput = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[\p{L}\p{M}\p{N} ._()-]+$/u),
});

function validated(raw: unknown) {
  const data = credential.parse(raw);
  if (data.id !== data.rawId) throw new Error('Invalid credential');
  const bytes = Buffer.from(data.response.clientDataJSON, 'base64url');
  const client = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
  if (
    (client.crossOrigin !== undefined && client.crossOrigin !== false) ||
    client.topOrigin !== undefined
  )
    throw new Error('Embedded operation rejected');
  return data;
}

function expected(site: Site, challenge: string) {
  return {
    expectedOrigin: site.origin,
    expectedRPID: site.rpID,
    expectedChallenge: challenge,
    requireUserVerification: true,
  };
}

// A malformed, expired or unverified response never yields credential material.
// Verification exceptions must not escape into logs or be reflected to the browser.
export async function registerCredential(site: Site, challenge: string, raw: unknown) {
  try {
    const data = validated(raw);
    const attestationObject = base64.max(65536).parse(data.response.attestationObject);
    const result = await verifyRegistrationResponse({
      ...expected(site, challenge),
      requireUserPresence: true,
      response: {
        ...data,
        response: { clientDataJSON: data.response.clientDataJSON, attestationObject },
      },
    });
    if (!result.verified || !result.registrationInfo.userVerified) return null;
    const { credential } = result.registrationInfo;
    return credential.id === data.id ? credential : null;
  } catch {
    return null;
  }
}

export async function verifyCredential(
  site: Site,
  keys: OwnerPasskey[],
  challenge: string,
  raw: unknown,
) {
  try {
    const data = validated(raw);
    const key = keys.find((k) => k.credentialId === data.id);
    if (!key) return null;
    const authenticatorData = base64.max(8192).parse(data.response.authenticatorData);
    const signature = base64.max(4096).parse(data.response.signature);
    const handle = data.response.userHandle;
    if (handle != null && handle !== userHandle(key.userId).toString('base64url')) return null;
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      ...expected(site, challenge),
      response: {
        ...data,
        response: { clientDataJSON: data.response.clientDataJSON, authenticatorData, signature },
      },
      credential: {
        id: key.credentialId,
        publicKey: new Uint8Array(key.publicKey),
        counter: Number(key.counter),
      },
    });
    return verified && authenticationInfo.userVerified
      ? { id: key.id, counter: authenticationInfo.newCounter }
      : null;
  } catch {
    return null;
  }
}
