import type { AnnualPaymentMethod, ShamCashConfig } from '@homeservicemarketplace/contracts';
import type { Lang } from './display';
import {
  acceptsAccountMethod,
  isSypPaymentText,
  validAnnualPaymentMethod,
} from '@homeservicemarketplace/contracts';

export type PaymentKind = AnnualPaymentMethod['kind'];

const labels: Record<PaymentKind, [string, string]> = {
  QR: ['رمز QR', 'QR code'],
  TRANSFER: ['تحويل أو دفع يدوي', 'Transfer or manual payment'],
  LINK: ['صفحة دفع خارجية', 'Hosted payment page'],
  OFFICE: ['دفع نقدي في المكتب', 'Cash at the office'],
};

export const paymentKinds = Object.keys(labels) as PaymentKind[];

export function kindLabel(kind: PaymentKind, lang: Lang) {
  return labels[kind][lang === 'ar' ? 0 : 1];
}

export function isCountryMethod(config: ShamCashConfig): config is AnnualPaymentMethod {
  return 'kind' in config;
}

export function isShamCash(method: AnnualPaymentMethod) {
  return method.id === 'shamcash' && method.countryCode === 'SY' && method.kind === 'QR';
}

export function methodName(method: ShamCashConfig, lang: Lang) {
  if (!isCountryMethod(method)) return lang === 'ar' ? 'شام كاش' : 'ShamCash';
  return lang === 'ar' ? method.nameAr || method.nameEn : method.nameEn || method.nameAr;
}

export const emptyDestination = {
  checkoutUrl: '',
  qrImageUrl: '',
  officeAddress: '',
  officePhotos: [] as string[],
};

export function newMethod(
  countryCode: string,
  kind: PaymentKind,
  nameAr = '',
  nameEn = '',
): AnnualPaymentMethod {
  return {
    ...emptyDestination,
    countryCode,
    version: 0,
    id: '',
    kind,
    nameAr,
    nameEn,
    enabled: false,
    instructionsAr: '',
    instructionsEn: '',
    recipientLabel: '',
  };
}

export function validInstructions(config: ShamCashConfig) {
  return [config.recipientLabel, config.instructionsAr, config.instructionsEn].every(
    isSypPaymentText,
  );
}

export function validDestination(config: ShamCashConfig, qrValid: boolean) {
  return isCountryMethod(config)
    ? validAnnualPaymentMethod(config, qrValid) &&
        (!config.enabled || acceptsAccountMethod(config, config.countryCode))
    : validInstructions(config) &&
        (!config.enabled || Boolean(config.recipientLabel.trim() && qrValid));
}
