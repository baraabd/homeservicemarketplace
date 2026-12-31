# BAmrak analytics and registration recovery

## Deployment order

Use the repository toolchain (Node 24.21.0, pnpm 10.32.1). On a backed-up target, point DATABASE_URL at the intended PostgreSQL database. Follow the normal migration release process before starting the new API. The migration adds nine isolated tables, foreign keys, checks, partial unique indexes for page views and scroll milestones, and one default rules row. It does not import historical visits.

```sh
pnpm install --frozen-lockfile
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database migrate:deploy
pnpm --filter @homeservicemarketplace/database build
pnpm --filter @homeservicemarketplace/api build
pnpm --filter @homeservicemarketplace/web build
```

Set VITE_API_URL to the deployed API origin before building the web app. Roll out the API before the clients. A rollback can keep the additive tables in place and stop workers with TRACKING_WORKER_ENABLED=false. Keep production credentials in a secret manager. Use independent random secrets of at least 32 characters each, for example four separate runs of `openssl rand -hex 32`. Never place a signing key in Vite.

| Variable                       | Operator action                                                                                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TRACKING_CONTACT_PEPPER        | Required for contact capture. Rotating it changes lookup hashes. Missing pepper rejects contact capture without delaying verification beyond the client budget.                                                        |
| TRACKING_RECOVERY_KEY          | Independent AES-GCM key material. Store only explicitly opted-in reminder contacts. Drain or discard old encrypted work before rotation.                                                                               |
| TRACKING_MMP_SECRET            | Share only with the trusted installation adapter. Without this secret all postbacks fail authentication.                                                                                                               |
| TRACKING_WEBHOOK_SECRET        | Sign the outbound adapters. They must verify signatures and deduplicate Idempotency-Key before performing side effects.                                                                                                |
| TRACKING_RECOVERY_URL          | Trusted HTTPS endpoint responsible for channel policy, opt-outs, ownership checks, rate limits and actual delivery. Only the opted-in reminder adapter receives a contact. Disable request body logging on both sides. |
| TRACKING_CONVERSION_URL        | HTTPS endpoint to fan out consented conversions to the configured warehouse or advertising partners. It receives a conversion event ID, event name, role, time and attribution properties.                             |
| TRACKING_WORKER_ENABLED        | Defaults to true outside tests. The in-process worker polls every 15 seconds, sweeps stale leads and expired data every minute, and uses conditional claims across replicas. No separate cron installation.            |
| TRACKING_RETENTION_DAYS        | 7–365, default 90. Purge expired sessions by last activity with their child records and remove old tracking audits in batches.                                                                                         |
| TRACKING_GEO_TRUSTED           | Leave false unless the edge strips client-supplied X-Geo-Country and X-Geo-Region and writes verified codes itself. No raw address is collected in analytics.                                                          |
| FRONTEND_URL                   | Trusted website origin for direct API short links.                                                                                                                                                                     |
| VITE_TRACKING_SUPPORT_WHATSAPP | Public support number, international digits without the plus sign. No automated send by the help button.                                                                                                               |

## Consent and identities

Analytics, advertising identifiers and reminders are separate opt-ins. The privacy control stores a necessary preference. DNT and GPC turn off analytics. Help remains usable with tracking off. Sessions expire after 30 minutes idle and the browser's attribution identifier expires after 30 days. The admin center therefore represents consenting traffic, not a census of all visitors. Never put personal information into campaign names, paths, or campaign identifiers.

A tab creates separate random public and secret UUIDs after opt-in. The server stores only a digest of the capability. The browser sends the capability to the collector in JSON, or as X-Tracking-Session with the public ID and secret separated by a period on selected same-API calls. Exclude that header and request bodies from proxy and APM logs. Analytics events never take a caller-supplied user ID. Authentication and actual provider submission are authoritative for completion. An initial provider account is not a completed application, and an application is not approval to work.

A verified account can attach to that consented session. A background job fills unlinked events for that same session within seven days. Conflicting verified bindings produce an identity.conflict audit and are never reassigned. Withdrawal deletes the current session's payloads, leads, bindings and jobs and keeps a minimal revocation row against delayed retries. The device resets on account boundaries. Withdrawals cannot retract events already delivered externally. Apply the corresponding deletion and opt-out policy at each destination.

## Routes and operator workflow

The same handlers accept the native /v1 prefix and the external /api/v1 prefix. Requests share the existing Redis-backed throttler. All tracking dates are UTC.

- POST /v1/tracking/events/batch accepts the shared session envelope and 1–25 version 1.0.0 signals. The server validates clock skew within five minutes and rejects unknown keys. Event retries reuse both UUIDs. Page scroll milestones and full-site completion have independent deduplication.
- POST /v1/tracking/leads/progress receives signup steps. Only contact_entered accepts a submitted contact. A help request before contact is held as a session event and folded into a lead on submission. POST /v1/tracking/leads/feedback accepts a step and an optional reason. Omitting the reason requests help.
- POST /v1/tracking/identify requires verified authentication and the ordinary cookie CSRF protection. POST /v1/tracking/withdraw requires the tab capability. GET /v1/tracking/rules exposes only the assistance threshold.
- GET /r/:slug and /r/{customer|provider}/:slug support allowlisted destinations. The web resolver GET /v1/tracking/resolve/:slug adds campaign context. Opening is counted only on an opted-in destination, which avoids counting redirects before consent.
- /admin/tracking requires a current admin role. API reads require audit:read and user:read:any. Writes also require user:write:any and fresh membership. Reports cover UTC ranges of at most 366 days. Visits exclude synthetic mobile postback sessions. Link efficiency uses signups divided by clicks. Roles can represent distinct journeys by the same person.
- GET /v1/admin/tracking/{overview, funnels, events, leads, leads/:id, links, config} supplies the five tabs. Use the returned nextCursor to continue a list. The event CSV endpoint is GET /v1/admin/tracking/events/export. It streams masked identifiers and defends against spreadsheet formulas. Reads and changes record only the operation, actor, target and correlation ID. Admin notes must exclude personal or authentication information.
- PATCH /v1/admin/tracking/leads/:id assigns an active operator, sets follow-up state or notes, and can request an eligible reminder. Only the backend may mark a registration complete. POST /v1/admin/tracking/links creates a smart link and PATCH /v1/admin/tracking/links/:id toggles it. PUT /v1/admin/tracking/config updates the validated thresholds.
- The Rules tab shows adapter configuration, last postback and pending/dead counts. Delivery uses a 30-second lease, five-second request timeout, exponential backoff and six attempts. Investigate deadAt rows by job ID without printing payloads. After correcting the destination, confirm the idempotency key at the receiver before requeuing that one job. Do not retry expired or revoked reminders.

## Mobile attribution adapter

Set APPLE_TEAM_ID, CLIENT_ANDROID_SHA256 and the shared VITE_BAMRAK_ANDROID_URL and VITE_BAMRAK_IOS_URL in the mobile / web release configuration. Serve generated AASA and assetlinks files from the verified host. Test /r/customer and /r/provider on signed builds. Google Play receives a referrer only with marketing consent. An authorized native adapter can listen for bm:attribution-ready, carrying anonymous session_id, install_id and platform, and associate them with the provider's own installation postback. It must recheck consent and verify store data before forwarding it. iOS Universal Links alone cannot prove installation.

Expose POST /api/v1/tracking/webhooks/mmp to the adapter. The provider or adapter maps its own identifiers to stable UUID v4 or v7 values and signs the exact UTF-8 bytes. Standard partner payloads must be normalized by the trusted adapter. Use Content-Type application/json, X-Tracking-Timestamp in Unix seconds and X-Tracking-Signature as lowercase hex HMAC-SHA256 with TRACKING_MMP_SECRET over the timestamp, a literal period and the original body. The signature window is five minutes. Keep timestamps in ISO UTC. Actual installation events may arrive up to 30 days late. Retries reuse both IDs with a fresh signature. The example uses illustrative UUIDs only. Generate fresh identifiers for each new installation and event.

```json
{
  "schema_version": "1.0.0",
  "event_id": "00000000-0000-4000-8000-000000000001",
  "idempotency_key": "00000000-0000-4000-8000-000000000002",
  "install_id": "00000000-0000-4000-8000-000000000003",
  "event_name": "app_installed",
  "app_role": "provider_app",
  "platform": "android",
  "occurred_at": "2026-12-30T09:00:00.000Z",
  "consent_granted": true,
  "marketing_consent": false,
  "utm": { "source": "store" }
}
```

The other names are app_first_open and deferred_deep_link_matched. Use customer_app for customers and ios for iOS. The optional fields session_id, attributed_link_id and installed_at reference a consented journey, active smart link UUID and installation timestamp. Only app_installed counts toward the install KPI. A deferred match can attribute an earlier install. The outbound adapter uses the same timestamp and signature scheme with TRACKING_WEBHOOK_SECRET. Third-party onboarding, credentials and real-device acceptance are release operations.
