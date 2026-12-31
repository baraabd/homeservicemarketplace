// Optional query parameters for GET /v1/me/notifications. All optional;
// defaults: every notification (read + unread), newest first, page size
// 50. The unread filter drives the drawer's "New" section count without
// a second round-trip.
//
// `experience` (Sprint 5.5) scopes the feed to one user-experience.
// The server derives the experience from the notification's
// `deepLink` prefix (`/home/...` => seeker, `/provider/...` =>
// provider, `/admin/...` => admin) — no schema column needed.
// The installed app requests one paginated participant inbox. Administrative
// notices remain separate. Existing per-workspace filters are still supported.
export type NotificationExperience = 'seeker' | 'provider' | 'admin' | 'marketplace';

export interface ListNotificationsQuery {
  unread?: boolean;
  experience?: NotificationExperience;
  limit?: number;
  cursor?: string;
}
