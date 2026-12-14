import type { ProviderCapabilitiesResponse } from '@homeservicemarketplace/contracts';

/** Suspended providers get a narrow renewal exception only when the server
 * explicitly permits both the workflow and its next step. It never grants work. */
export function canManageIdentityRenewal(
  capabilities: ProviderCapabilitiesResponse | null | undefined,
): boolean {
  return (
    capabilities?.primaryReason === 'PROVIDER_SUSPENDED' &&
    Array.isArray(capabilities.allowed) &&
    capabilities.allowed.includes('MANAGE_VERIFICATION') &&
    Array.isArray(capabilities.nextActions) &&
    (capabilities.nextActions.includes('VERIFY_IDENTITY') ||
      capabilities.nextActions.includes('WAIT_FOR_REVIEW'))
  );
}

/** Use the same rule for reading the case and showing its actions. */
export function canManageVerificationCase(
  capabilities: ProviderCapabilitiesResponse | null | undefined,
): boolean {
  if (!capabilities) return false;
  switch (capabilities.primaryReason) {
    case 'ACCOUNT_INELIGIBLE':
    case 'PROVIDER_TERMINATED':
    case 'NO_PROVIDER_PROFILE':
      return false;
    case 'PROVIDER_SUSPENDED':
      return canManageIdentityRenewal(capabilities);
    default:
      return capabilities.allowed.includes('MANAGE_VERIFICATION');
  }
}
