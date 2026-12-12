# Sprint TM-01 — Technical incident monitoring

## Problem and scope

Provider onboarding failures were visible in a browser console but had no durable owner, priority, occurrence count or remediation history. This sprint adds backend incident records and restricted technical-team access. The console UI and provider recovery UX are separate dependent sprints.

## Delivered behavior

- Application HTTP 5xx failures are recorded without changing the original response. Authenticated browser reports accept known codes and static route templates; browser extensions, monitoring recursion and private payloads are excluded.
- PostgreSQL fingerprint locking groups repeated failures across replicas. One correlated browser/server request counts once, and server evidence can upgrade an earlier browser observation. A fresh recurrence reopens a resolved incident.
- Critical onboarding failures produce an administrator notification backed by the existing transactional notification outbox. Counts distinguish active incidents from individual occurrences.
- The response team can filter/paginate incidents, inspect bounded occurrences and an assignment/status timeline, assign work, change priority and resolve with a classified resolution. Updates require the version read by the operator.
- Technical accounts use a dedicated email/password route and the existing signed, revocable cookie sessions. Their role has no marketplace grants. Other authenticated HTTP routes and marketplace socket connections reject technical sessions; session identity, refresh and logout remain available.
- A current administrator with `user:write:any` may create, disable, restore or reset a technical account. There is no public enrollment and no seeded password/account. Disabling or resetting revokes existing sessions.
- Recovery stores private pending onboarding values separately from technical telemetry. Required-task deferral needs a recent matching server failure owned by that provider; portfolio reminders can also describe browser network failure. Identity, legal consent and work authorization are not waived.

## Data and deployment

Forward migration: `20261212070000_technical_incident_monitor`. It adds incidents, occurrences, timeline events and private provider deferrals. Apply the repository's normal migration/deployment procedure. The existing access-reference initializer creates the `technical` system role with no permissions; it preserves existing roles and grants. No existing migration is edited.

API prefixes: `/v1/technical/auth/login`, `/v1/technical/incidents`, `/v1/technical/accounts`. Administrator notifications open `/admin/technical-errors/:id`.

Telemetry deliberately excludes raw error messages/stacks, request bodies, phone numbers, emails, credentials and signed URLs. Safe request correlation IDs and recognized storage diagnostic codes allow operators to find the original protected server log. Staff notes are bounded and common secrets/contact forms are redacted; responders must not paste sensitive data into notes.

## Verification

- Contract and API TypeScript checks passed on the implementation.
- Seven focused unit/regression suites passed: 90 cases covering privacy, credential isolation, lockout persistence, DTO rejection (including explicit null account mutations), fresh staff access, authenticated-route scope, exception behavior and reference-role initialization.
- Realtime, session-validation and session-status regression suites passed: 120 cases, including technical and mixed-role socket rejection before any room join.
- PostgreSQL 16.16 applied all 91 forward migrations to a fresh, disposable database after incorporating develop `33229a7d`. Four access-reference bootstrap cases passed, preserving existing grants and creating the empty technical role without an account or password.
- Eight real PostgreSQL service cases passed: concurrent fingerprint deduplication, correlated browser/server evidence, optimistic update conflicts, resolution and recurrence, owned deferral proof, sanitized projections, real password hashing/session revocation and committed lockout audits. The reporter-versus-resolution regression holds a real reporter immediately after its database read, verifies that the operator waits on the same PostgreSQL advisory lock, and verifies a stale resolution returns 409. It failed before the concurrency correction and passed afterward.
- Nine real AppModule HTTP cases passed with PostgreSQL 16.16 and Redis 7.4.2: administrator provisioning, neutral credential refusal, HttpOnly cookie sign-in and refresh, CSRF, route/SSE isolation, current membership checks, injected portfolio 503 capture and critical notification, versioned decisions, immediate revocation, and actual report/login throttling. Explicit null account mutations return 400 and leave the session intact. Only the storage dependency was deliberately fault-injected for the 503 scenario; the real media controller, exception filter, incident persistence and notification outbox executed.
- The updated develop base and concurrency correction were verified together: all 37 cases across the incident, HTTP, reference-bootstrap, seed and AppModule suites passed; contracts/database builds and API TypeScript checks passed. This includes five AppModule wiring cases alongside the focused incident and identity acceptance above.

The two new integration suites run under the repository's existing `RUN_DB_INTEGRATION=1` gate; the full HTTP suite additionally requires `RUN_REDIS_INTEGRATION=1`, already set by Integration & E2E CI. Run them with a disposable migrated database and a reachable Redis service:

```bash
RUN_DB_INTEGRATION=1 RUN_REDIS_INTEGRATION=1 pnpm --filter @homeservicemarketplace/api exec jest --runInBand test/integration/technical-incidents.integration.spec.ts test/integration/technical-monitor-http.integration.spec.ts
```

## Operational limits

If the database itself is unavailable, persistent incident creation is unavailable too. Reporting is bounded and best effort so it cannot hide or replace the original error; protected server logs remain the fallback. Incident capture does not repair software automatically or claim a deployment occurred. Staff resolve only after the actual fix has been verified; recurrence reopens the ticket.

No production service, owner database, credentials or user account was changed by implementation tests. Rollback uses reviewed source changes and retains the forward schema and operational history.
