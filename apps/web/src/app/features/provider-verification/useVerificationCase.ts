import { useQuery } from '@tanstack/react-query';
import type {
  ProviderVerificationCase,
  ProviderVerificationRequirement,
} from '@homeservicemarketplace/contracts';
import { getVerificationCase } from '../../../lib/provider/provider-verification-api';
import { useProviderCapabilities } from '../../hooks/provider/useProviderCapabilities';
import { VERIFICATION_CASE_QUERY_KEY, verificationRefreshInterval } from './verification-query';
import { deriveVerificationView, type VerificationInput } from './verification-view-state';

function isIdentity({ kind, serviceCategoryId }: ProviderVerificationRequirement) {
  return (
    serviceCategoryId === null &&
    (kind === 'INDIVIDUAL_IDENTITY' || kind === 'AUTHORIZED_REPRESENTATIVE_IDENTITY')
  );
}

export function identityRequirement(current: ProviderVerificationCase | null) {
  return current?.verificationRequired && Array.isArray(current.requirements)
    ? (current.requirements.find(isIdentity) ?? null)
    : null;
}

export function currentDocument(
  current: ProviderVerificationCase | null,
  target: ProviderVerificationRequirement | null,
) {
  if (!target || !Array.isArray(current?.documents)) return null;
  return (
    current.documents.find(
      (doc) =>
        !doc.superseded &&
        doc.kind === target.kind &&
        doc.serviceCategoryId === target.serviceCategoryId,
    ) ?? null
  );
}

export function currentIdentityDocument(current: ProviderVerificationCase | null) {
  return currentDocument(current, identityRequirement(current));
}

/** Never reveal a cached case or issue a restricted request until this visit's
 * capabilities have resolved. Keep scan polling consistent across screens. */
export function useVerificationCase(profile: VerificationInput['profile'] = null) {
  const capsQuery = useProviderCapabilities();
  const canReadCase =
    capsQuery.isFetchedAfterMount &&
    capsQuery.isSuccess &&
    capsQuery.data?.allowed?.includes('MANAGE_VERIFICATION') === true;
  const caseQuery = useQuery({
    queryKey: VERIFICATION_CASE_QUERY_KEY,
    queryFn: getVerificationCase,
    enabled: canReadCase,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) => {
      if (!canReadCase || query.state.status === 'error') return false;
      return verificationRefreshInterval(query.state.data?.case);
    },
  });
  const loading =
    !capsQuery.isFetchedAfterMount ||
    capsQuery.isLoading ||
    (canReadCase && (!caseQuery.isFetchedAfterMount || caseQuery.isLoading));
  const failed = capsQuery.isError || (canReadCase && caseQuery.isError);
  const verificationCase =
    canReadCase && !loading && !failed ? (caseQuery.data?.case ?? null) : null;
  const view = deriveVerificationView({
    capabilities: capsQuery.data ?? null,
    verificationCase,
    profile,
  });
  function retry() {
    void capsQuery.refetch();
    // An explicit refetch bypasses enabled, so the guard applies here too.
    if (canReadCase && caseQuery.isError) void caseQuery.refetch();
  }
  return { capsQuery, caseQuery, canReadCase, loading, failed, verificationCase, view, retry };
}
