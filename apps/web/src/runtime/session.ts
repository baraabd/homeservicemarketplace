import { nativeRuntime } from './environment';

const key = 'bamrak.refresh.v1';
export const mobileLogout = '/v1/auth/mobile/logout';
let access: string | null = null;
let revision: string | undefined;
let serial = Promise.resolve();
let generation = 0;

// The library has a browser implementation. Never invoke it without an
// actual native plugin, including during failed/partial shell upgrades.
async function vault() {
  const { Capacitor } = await import('@capacitor/core');
  if (
    !nativeRuntime ||
    !Capacitor.isNativePlatform() ||
    !Capacitor.isPluginAvailable('SecureStorage')
  )
    throw new Error('Secure storage unavailable');
  return import('@aparajita/capacitor-secure-storage');
}

function enqueue(operation: () => Promise<void>) {
  const task = serial.then(operation);
  serial = task.catch(() => undefined);
  return task;
}

export const currentAccessToken = () => access;
export const sessionRevision = () => revision;

export async function refreshCredential() {
  await serial;
  const { SecureStorage } = await vault();
  const value = await SecureStorage.get(key, false, false);
  return typeof value === 'string' && value ? value : null;
}

// A cold start uses a credential-free /session read. Its null response
// triggers the existing single-flight rotation if a secure credential exists.
export async function prepareSession() {
  if (!nativeRuntime || revision) return;
  const atStart = generation;
  if ((await refreshCredential()) && atStart === generation && !revision)
    revision = crypto.randomUUID();
}

export async function acceptSession(data: { tokens?: unknown }, current: () => boolean) {
  const tokens = data?.tokens as {
    accessToken?: unknown;
    refreshToken?: unknown;
    expiresIn?: unknown;
  } | null;
  if (
    !tokens ||
    typeof tokens.accessToken !== 'string' ||
    !tokens.accessToken ||
    typeof tokens.refreshToken !== 'string' ||
    !tokens.refreshToken ||
    typeof tokens.expiresIn !== 'number' ||
    !Number.isSafeInteger(tokens.expiresIn) ||
    tokens.expiresIn <= 0
  )
    throw new Error('Invalid mobile session');
  const { accessToken, refreshToken, expiresIn } = tokens;
  data.tokens = null;
  const atStart = generation;
  await enqueue(async () => {
    const { SecureStorage, KeychainAccess } = await vault();
    if (atStart !== generation || !current()) throw new Error('Session changed');
    await SecureStorage.set(
      key,
      refreshToken,
      false,
      false,
      KeychainAccess.whenUnlockedThisDeviceOnly,
    );
    if (atStart !== generation || !current()) {
      await SecureStorage.remove(key, false);
      throw new Error('Session changed');
    }
    access = accessToken;
    revision = crypto.randomUUID();
  });
  return expiresIn;
}

export function forgetSession() {
  if (!nativeRuntime) return Promise.resolve();
  generation++;
  access = null;
  revision = undefined;
  return enqueue(async () => {
    const { SecureStorage } = await vault();
    await SecureStorage.remove(key, false);
  });
}
