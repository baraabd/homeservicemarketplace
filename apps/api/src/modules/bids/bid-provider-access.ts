import { ProviderCapability } from '@homeservicemarketplace/contracts';
import type { BidStatus, ServiceRequestStatus } from '@homeservicemarketplace/database';
import type { ProviderCapabilityService } from '../provider/capability/provider-capability.service';

type Provider = Parameters<ProviderCapabilityService['canFromProjection']>[0] & {
  userId: string | null;
};

/**
 * Applies only after request ownership has been established. Pending offers
 * require new-work eligibility. An existing booking is a separate obligation.
 * Provider subscription does not gate customer access to either.
 */
export function canAccessBidProvider(
  capabilities: ProviderCapabilityService,
  { provider, status }: { provider: Provider; status: BidStatus },
  seekerUserId: string,
  requestStatus: ServiceRequestStatus,
): boolean {
  if (!provider.userId || provider.userId === seekerUserId || provider.deletedAt) return false;
  if (status === 'ACCEPTED') {
    return capabilities.canFromProjection(provider, ProviderCapability.ManageBookings);
  }
  return (
    status === 'PENDING' &&
    requestStatus === 'OPEN_FOR_BIDS' &&
    capabilities.canFromProjection(provider, ProviderCapability.SubmitBid)
  );
}
