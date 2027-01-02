import type { PrismaTx } from '@homeservicemarketplace/database';

// Shared across keyed and bulk writers. This locks even when there is no
// PlatformSetting row yet, so two simultaneous first writes cannot both win.
export async function lockPlatformSettings(tx: PrismaTx, keys: readonly string[]): Promise<void> {
  for (const key of [...keys].sort())
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`platform_setting:${key}`}))`;
}

/** Readers can run concurrently, but the setting cannot change before they commit. */
export async function lockPlatformSettingForRead(tx: PrismaTx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${`platform_setting:${key}`}))`;
}
