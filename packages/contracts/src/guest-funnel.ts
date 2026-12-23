/** Anonymous event counts. Never join these to accounts, sessions or requests. */
export const GUEST_FUNNEL_STEPS = [
  'explore',
  'service',
  'answered',
  'verification',
  'verified',
  'published',
] as const;

export type GuestFunnelStep = (typeof GUEST_FUNNEL_STEPS)[number];

export interface GuestFunnelEvent {
  step: GuestFunnelStep;
}

export interface AdminGuestFunnel {
  range: { from: string; to: string };
  counts: Record<GuestFunnelStep, number>;
}
