/** An approved operating area can only move through its review workflow.
 * Check both lifecycle generations so inconsistent legacy axes cannot reopen
 * the onboarding/profile write routes. */
export function hasApprovedWorkArea(profile: {
  status: string;
  onboardingState?: string | null;
}): boolean {
  return (
    profile.status === 'ACTIVE' ||
    profile.status === 'SUSPENDED' ||
    profile.onboardingState === 'ACCEPTED'
  );
}

export const WORK_AREA_PROFILE_FIELDS = [
  'serviceAreaCity',
  'serviceAreaCountry',
  'serviceAreaLat',
  'serviceAreaLng',
  'serviceAreaRadiusKm',
] as const;
