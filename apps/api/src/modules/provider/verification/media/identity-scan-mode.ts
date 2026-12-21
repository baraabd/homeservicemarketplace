import type { IdentityScanSettings } from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';

// Kept outside the generic settings registry. Only the dedicated policy route
// can enable manual review, and a scanner outage never changes this setting.
export const IDENTITY_SCAN_MODE_KEY = 'verification.identity.scan_mode';

export async function readIdentityScanMode(
  db: Pick<PrismaTx, 'platformSetting'>,
): Promise<IdentityScanSettings['mode']> {
  const setting = await db.platformSetting.findUnique({
    where: { key: IDENTITY_SCAN_MODE_KEY },
    select: { value: true },
  });
  return setting?.value === 'MANUAL' ? 'MANUAL' : 'CLAMAV';
}
