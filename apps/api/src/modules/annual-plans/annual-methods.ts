import {
  acceptsAccountMethod,
  type AnnualPaymentMethod,
  type ShamCashConfig,
} from '@homeservicemarketplace/contracts';
import type { PrismaTx } from '@homeservicemarketplace/database';
import { AppError } from '../../shared/errors/app-error';
import {
  enforceSyrianMarket,
  salesAllowedIn,
  SYRIAN_SERVICE_MARKET,
} from '../../config/commercial-market';
import { storedMethodSchema, paymentDraft } from './annual-plan-policy';
import { getShamCashConfig } from './annual-plan-resolver';
import { conflict } from './shamcash.policy';

export function shamCashMethod(config: ShamCashConfig): AnnualPaymentMethod {
  return {
    ...config,
    id: 'shamcash',
    countryCode: 'SY',
    nameAr: 'شام كاش',
    nameEn: 'ShamCash',
    kind: 'QR',
    checkoutUrl: '',
    officeAddress: '',
    officePhotos: [],
  };
}

export function readDestination(row: {
  id: string;
  countryCode: string;
  enabled: boolean;
  version: number;
  value: unknown;
}) {
  const value = paymentDraft(row.value);
  const result = storedMethodSchema.safeParse(value);
  if (
    !result.success ||
    result.data.id !== row.id ||
    !(
      row.value &&
      typeof row.value === 'object' &&
      'enabled' in row.value &&
      row.value.enabled === row.enabled
    ) ||
    result.data.countryCode !== row.countryCode ||
    result.data.version !== row.version
  ) {
    throw new AppError('DEPENDENCY_UNAVAILABLE', 'Invalid payment destination.', 503);
  }
  return result.data;
}

export async function listDestinations(tx: PrismaTx, countryCode?: string) {
  if (countryCode && !salesAllowedIn(countryCode)) return [];
  const market = enforceSyrianMarket() ? { countryCode: SYRIAN_SERVICE_MARKET.countryCode } : {};
  const rows = await tx.annualPaymentMethod.findMany({
    where: countryCode ? { countryCode, enabled: true } : market,
    orderBy: [{ countryCode: 'asc' }, { id: 'asc' }],
  });
  const methods = rows.map(readDestination);
  return countryCode
    ? methods.filter((method) => acceptsAccountMethod(method, countryCode))
    : methods;
}

/** Called both before scanning and again under the profile lock before binding evidence. */
export async function lockDestination(tx: PrismaTx, id: string, countryCode: string) {
  if (!salesAllowedIn(countryCode)) throw conflict('STALE_TERMS');
  if (id === 'shamcash') {
    if (countryCode !== 'SY') throw conflict('STALE_TERMS');
    await tx.$queryRaw`SELECT id FROM "ShamCashGatewayConfig" WHERE id='shamcash' FOR SHARE`;
    return shamCashMethod(await getShamCashConfig(tx));
  }
  await tx.$queryRaw`SELECT id FROM "AnnualPaymentMethod" WHERE id=${id} FOR SHARE`;
  const row = await tx.annualPaymentMethod.findUnique({
    where: { id, countryCode, enabled: true },
  });
  if (!row) throw conflict('STALE_TERMS');
  const method = readDestination(row);
  if (!acceptsAccountMethod(method, countryCode)) throw conflict('STALE_TERMS');
  return method;
}

export function paymentRail(method: AnnualPaymentMethod) {
  if (method.id === 'shamcash') return 'SHAM_CASH';
  if (method.kind === 'OFFICE') return 'CASH_OFFICE';
  return method.rail ?? 'MANUAL_EXTERNAL';
}
