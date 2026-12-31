// Sprint 9B.22 — what a CUSTOMER may see of a provider.
//
// docs/sprint-09b22/PUBLIC_PROFILE_AND_PORTFOLIO.md
//
// THIS TYPE IS THE ALLOWLIST.
//
// Not a filter applied to a bigger object — a separate shape that has nowhere
// to put the things a customer must never receive. A phone number cannot leak
// through a field that does not exist, and a reviewer can check the guarantee
// by reading thirty lines instead of auditing every query that ever touches a
// provider row.
//
// WHAT IS DELIBERATELY ABSENT, and why each one would be a breach:
//
//   phoneNumber, email          — contact details. The marketplace introduces
//                                 people through the platform; a profile that
//                                 hands out a number bypasses every protection
//                                 that exists around that introduction.
//   userId, providerProfileId   — raw internal identifiers correlate a person
//                                 across every other surface that exposes one.
//                                 This shape carries NO identifier at all, and
//                                 needs none. The authenticated directory
//                                 carries an opaque handle separately.
//   serviceAreaLat/Lng          — exact coordinates. Sprint 9B.19 established
//                                 that a provider's base is usually their home.
//   workshopAddressLine         — an exact address, same reason.
//   serviceAreaRadiusKm         — how far someone travels is operational, and
//                                 combined with a city it narrows where they
//                                 are.
//   storageKey, mediaAssetId    — a storage key is a capability in this system.
//                                 Portfolio media is published as a URL and
//                                 nothing else.
//   verification evidence       — restricted media. It shares a table with
//                                 portfolio media and nothing else; see
//                                 portfolio-policy.ts.
//   moderationState             — an internal review state. A customer sees the
//                                 photos that passed, not the queue.
//
// The owner preview and signed-in certified directory share this allowlist.
// A provider's private onboarding draft cannot be used as a public profile.

/** One published portfolio image, as a customer receives it. */
export interface PublicPortfolioImage {
  /** Absolute and renderable. No storage key, no asset id, no owner segment
   *  that means anything to anyone outside the server. */
  url: string;
  /** Provider-written, already length-bounded. Null when they gave none. */
  title: string | null;
  description: string | null;
}

/** The provider's own words about what they do. */
export interface PublicProfileAbout {
  /** The professional title, e.g. "Certified electrician". */
  headline: string | null;
  bio: string | null;
}

/** Where they work, at the granularity a customer is given. */
export interface PublicProfileArea {
  /** The city the provider named, as they wrote it. Never a district, never a
   *  street, never a coordinate. */
  city: string | null;
  /** Display name of the country, in the provider's own language. */
  country: string | null;
}

/** The reputation signals that already appear on a bid. Repeated here rather
 *  than referenced so this shape stays independently readable — it is the
 *  thing a reviewer checks. */
export interface PublicProfileStanding {
  ratingAvg: number;
  reviewCount: number;
  completedJobs: number;
  verified: boolean;
  /** A founding professional badge is separate from identity verification. */
  founder?: boolean;
}

export interface ProviderPublicProfile {
  displayName: string;
  initials: string;
  /** The public avatar. Null when none was set. */
  avatarUrl: string | null;
  about: PublicProfileAbout;
  area: PublicProfileArea;
  standing: PublicProfileStanding;
  /** Only images that have PASSED review. An item awaiting moderation is not
   *  here, because it is not public. */
  portfolio: PublicPortfolioImage[];
  /** Leaf specialty labels the provider is APPROVED to work on, localised. A
   *  pending application is not a credential and does not appear. */
  services: string[];
}

/**
 * The preview response, which is the public projection PLUS the few facts a
 * provider needs in order to understand it.
 *
 * The extra fields are strictly ABOUT the preview — why something is missing —
 * and never additional provider data. Keeping them outside `profile` is what
 * lets a test assert that `profile` alone is the public shape.
 */
export interface ProviderPublicProfilePreviewResponse {
  profile: ProviderPublicProfile;
  /** Portfolio images uploaded but not yet visible to customers. A COUNT, not
   *  the items: the provider already sees them in their own gallery, and
   *  repeating them here would blur what "public" means on this screen. */
  awaitingReviewCount: number;
  /** True if a provider profile is available without signing in. */
  publicProfileRouteAvailable: boolean;
  /** Whether administrators can moderate portfolio images. */
  moderationReviewAvailable: boolean;
}
