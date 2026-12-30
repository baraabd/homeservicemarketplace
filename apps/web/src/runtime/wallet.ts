import { nativeRuntime } from './environment';

export function canUseApplePay() {
  if (nativeRuntime || !globalThis.isSecureContext) return false;
  try {
    const wallet = (globalThis as { ApplePaySession?: { canMakePayments(): boolean } })
      .ApplePaySession;
    return wallet?.canMakePayments() === true;
  } catch {
    return false;
  }
}
