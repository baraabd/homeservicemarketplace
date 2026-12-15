import { securePaymentUrl } from '@homeservicemarketplace/contracts';

export { securePaymentUrl };

export function imageSource(value: string) {
  return /^data:image\/(png|jpeg);base64,/i.test(value) || securePaymentUrl(value);
}
