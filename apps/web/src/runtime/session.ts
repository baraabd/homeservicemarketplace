import { nativeRuntime } from './environment';

const key = 'bamrak.refresh.v1';
export const mobileLogout = '/v1/auth/mobile/logout';
let access: string | null = null;
let revision: string | undefined;
let serial = Promise.resolve();
let generation = 0;
let logoutPending = false;
let volatileRevocation: string | null = null;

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
export const deviceLogoutPending = () => logoutPending;

// Only a plain string in the vault is a live session. Replace it in place
// on sign-out so an interrupted request cannot leave a second active copy.
function revocationOnly(value: unknown): string | null {
  if (
    value &&
    typeof value === 'object' &&
    'pendingLogout' in value &&
    typeof value.pendingLogout === 'string'
  )
    return value.pendingLogout;
  return null;
}

function invalidateAccess() {
  generation++;
  access = null;
  revision = undefined;
}

export async function refreshCredential() {
  const atStart = generation;
  await serial;
  if (logoutPending || atStart !== generation) return null;
  const { SecureStorage } = await vault();
  const value = await SecureStorage.get(key, false, false);
  if (atStart !== generation) return null;
  if (revocationOnly(value)) logoutPending = true;
  return typeof value === 'string' && value ? value : null;
}

export function beginDeviceLogout() {
  invalidateAccess();
  logoutPending = true;
  return enqueue(async () => {
    const { SecureStorage, KeychainAccess } = await vault();
    const value = await SecureStorage.get(key, false, false);
    if (typeof value !== 'string' || !value) return;
    try {
      await SecureStorage.set(
        key,
        { pendingLogout: value },
        false,
        false,
        KeychainAccess.whenUnlockedThisDeviceOnly,
      );
    } catch {
      // If the vault rejects a write, remove the live key. The current
      // process can still ask the server to revoke it, never to refresh it.
      volatileRevocation = value;
      await SecureStorage.remove(key, false);
    }
  });
}

export async function logoutCredential() {
  await serial;
  if (!logoutPending) return null;
  if (volatileRevocation) return volatileRevocation;
  const { SecureStorage } = await vault();
  return revocationOnly(await SecureStorage.get(key, false, false));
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
      // A newer generation has already queued its own cleanup. In
      // particular, sign-out needs the token that just finished rotating.
      if (atStart === generation) await SecureStorage.remove(key, false);
      throw new Error('Session changed');
    }
    logoutPending = false;
    volatileRevocation = null;
    access = accessToken;
    revision = crypto.randomUUID();
  });
  return expiresIn;
}

export function forgetSession() {
  if (!nativeRuntime) return Promise.resolve();
  invalidateAccess();
  return enqueue(async () => {
    const { SecureStorage } = await vault();
    await SecureStorage.remove(key, false);
    logoutPending = false;
    volatileRevocation = null;
  });
}
