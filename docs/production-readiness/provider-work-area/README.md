# Provider work-area review and map repair

## Scope

This change targets `develop`. The user authorized creating and merging a PR;
production publication remains a separate release. It does not activate a
deployment flag or accept any existing Railway environment patch.

The provider's operating area is a persisted business setting. Device GPS is
an optional input during setup, not an authority that changes the operating
city after login. An accepted provider must request administrative review of
subsequent country, city, point, radius or timezone changes.

## Behavior

- Registration always shows the supported-country picker. Reopening a saved
  service-area draft preserves its city and point without an automatic GPS
  overwrite. Explicitly changing the country clears the previous city/point.
  Country labels use the canonical ISO code, so opaque registry keys such as
  `market.SY` render as the localized country name in registration and settings.
- The first pointer/touch contact on a partly visible onboarding map focuses
  its surface without scrolling the surrounding form. Coordinates are therefore
  calculated at the point actually touched. Controls and markers retain native
  focus, and keyboard navigation, dragging and pinch zoom remain available.
- The jobs map displays the approved profile's saved area. Legacy city-only
  profiles may resolve their saved city within the selected country. A failed
  lookup shows an unavailable-map message and leaves requests accessible;
  there is no hardcoded Riyadh fallback.
- The floating request button sits in a full-width centered flex container.
  Its vertical motion does not overwrite the horizontal positioning, and RTL
  does not change the center. Its hit target is at least 44 CSS pixels high.
- Profile → Work area opens `/provider/profile/work-area`, including on a
  direct link or reload. The provider can submit a reason, inspect the pending
  proposal, or cancel it. Only one proposal can remain pending.
- `/admin/work-area-changes` displays the review queue and decision history.
  Authorized reviewers see the existing and proposed areas and must supply a
  decision reason. Read-only administrators cannot make decisions; self-review
  and revoked administrator membership/permissions are rejected by the API.
- Pending, rejected and cancelled proposals do not change marketplace matching.
  Approval atomically changes the approved area and revision, request status,
  recurring-hours timezone, audit entry and provider notification. Existing
  bookings and their scheduled timestamps remain unchanged; recurring local
  clock hours are retained in the newly approved timezone.
- A provider with a pending proposal observes the decision while in the
  workspace. A changed revision refreshes profile/capabilities and starts a
  fresh request scan; cards, cursors and open bidding/detail views from the old
  area do not remain under the new city label. Transient polling failures can
  recover; terminal authentication/authorization errors stop the retry loop.
- A protected request that still returns 401 after a successful refresh clears
  the current private session state. The fix is scoped to the current identity
  and does not sign out a new identity because an old request completed late.
  The screenshot alone does not establish the user's original cookie failure.
- If that authenticated session expires during onboarding, the static recovery
  screen remains available at `/provider/session-expired` after private state
  is removed. Signing in preserves the sanitized onboarding step, query and
  fragment. Initial anonymous visits and explicit logout keep their normal
  login flow; non-authentication failures do not become session-expiry events.
  The recovery page mounts no protected onboarding provider or draft queries.

## API and integrity

| Method | Route after `/v1`                               | Purpose                                     |
| ------ | ----------------------------------------------- | ------------------------------------------- |
| GET    | `/me/provider/work-area-change`                 | Consistent approved/pending/latest snapshot |
| POST   | `/me/provider/work-area-change`                 | Submit a revision-checked proposal          |
| POST   | `/me/provider/work-area-change/:id/cancel`      | Owner-only cancellation                     |
| GET    | `/admin/provider-work-area-changes`             | Status-filtered paginated queue/history     |
| POST   | `/admin/provider-work-area-changes/:id/approve` | Authorized approval                         |
| POST   | `/admin/provider-work-area-changes/:id/reject`  | Authorized rejection                        |

Writes use provider-row locks and current server-side authorization. Approval
revalidates market availability, coordinate pairs/ranges, configured market
bounds, radius and timezone. Duplicate identical actions are idempotent;
conflicting decisions and stale revisions return conflicts. The database
enforces one pending request per provider independently of the UI.

Legacy profile PATCH, onboarding LOCATION writes and automatic onboarding-radius
defaults cannot mutate an approved area. Both legacy status and onboarding state
are checked so inconsistent old records do not reopen an editing bypass.

### Schema and rollout

The additive migration is
`20261206020000_provider_work_area_change_review`: it adds a profile revision,
the proposal/history table, audit event values, indexes and database checks.
Existing approved fields are retained and start at revision zero. Apply the
migration before starting the new API, then ship the compatible web build.

For a source-based local API, after pulling the merged branch and installing
the pinned dependencies, run:

```sh
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database migrate:deploy
```

Use the local development database configuration and restart the API/web. For
the existing Docker app profile, rebuild its images; the compose migration job
must complete before the API starts:

```sh
docker compose -f infra/docker/docker-compose.yml --profile app up -d --build
```

No destructive reset, volume deletion, new production secret or external
WhatsApp message is part of this change.

### Geography limits

Country choices come from the operator's enabled market registry. City names
remain free text under the existing normalized city matching policy; this PR
does not add a municipal-boundary catalog. A map pin is optional, and changing
city without a new pin clears the old city's coordinates. Country-envelope
validation applies where the market declares bounds. These limits are visible
to the reviewer; they are not replaced with guessed city centroids.

## Verification

Local verification uses the repository-pinned Node 24.21.0 and pnpm 10.32.1.

The first PR security scan discovered two upstream advisories in the existing
lockfile. The compatible patch updates `engine.io` 6.6.12 → 6.6.13
([GHSA-c8pq-854x-25q2](https://github.com/advisories/GHSA-c8pq-854x-25q2)) and
`minimatch` 11.0.8 → 11.0.10
([GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w)).
No other resolved dependency version or audit policy is changed. Full and
production audits now report zero findings (1,238 and 555 dependencies).
The frozen install, workspace lint, 130 API realtime tests, 162 web realtime
tests, 62 security-policy tests, and actual local Socket.IO WebSocket/polling
connection, acknowledgment and payload-limit checks passed after the update.

The R27 performance comparison uses immutable dependency-only controls carrying
those same patched blobs; its budgets, validator and measurement matrix remain
unchanged. See [the successor control record](../../performance/post-r18/SECURITY_DEPENDENCIES_20261206.md).
The existing R09 real-API marketplace journey now submits a reviewed area
change, verifies unchanged feed/detail/bid eligibility while pending, rejects
provider self-approval, and uses a separate administrator's approval before
checking the moved boundary. Local isolated execution passed; final-head hosted
CI remains required for merge.

- PASS: final full web unit/component suite, 3,595 tests across 274 files,
  including the public recovery and private-cache/identity-boundary regressions.
- PASS: full hermetic API suite, 6,256 tests across 330 suites. Its 116
  database/external suites retain their normal environment gates; the affected
  database suites were separately executed with real PostgreSQL below.
- PASS: new real PostgreSQL 16 HTTP/transaction suite, 29 cases, including
  approval/rejection/cancellation, concurrent actions, DB uniqueness, stale
  revision, authorization loss, audit/notification rollback and legacy bypasses.
- PASS: 278 additional real-database regressions for geography authority,
  working-hours durability, onboarding defaults, capability routes and database
  constraints. All 81 migrations applied to the disposable test database.
- PASS: 41 real-service browser cases against fresh, runner-owned PostgreSQL 16,
  Redis 7, Mailpit, the real API and the built V2 application: nine onboarding
  repair cases, 18 R09 geography/approval cases and 14 R08 field-authority cases.
  These cover the first raw touch after denied GPS, drag/pinch, saved country
  and city after reload/login, private-state removal on session expiry,
  invalid/direct writes, pending-area isolation and separate-admin approval
  followed by feed/detail/bid eligibility changes. Every run exited zero with
  zero skipped cases, and its owned services were stopped. The local harness
  and browser configuration remain outside the repository; hosted gates are
  unchanged. Computed coordinate assertions retain ten decimal places to allow
  the last floating-point serialization digit without relaxing area boundaries.
- PASS: the full R10 working-hours real-service suite, 17/17 with zero skips,
  bringing the separately executed repairs/R08/R09/R10 journeys to 58/58.
  Its expired-session case requires the exact 401, removes the private hours
  editor, preserves the WORKING_HOURS return target on public recovery and
  sign-in, and proves the stored week and draft version remain unchanged.
  Real OTP sign-in returns to that step and restores the saved week before
  the existing reload check. The other 16 schedule, isolation, Arabic, touch
  and keyboard cases are unchanged; no production code or gate was changed
  for this test-contract correction.
- PASS: API and web TypeScript checks; web production build; E2E TypeScript.
- PASS: the full Phase 5 browser gate, 108 reference/visual/responsive cases.
  The work-area revision asserts visible, enabled, saved country/city controls.
  Both languages retain the frozen expired-session pixel/accessibility checks
  while additionally proving private-state removal, public recovery after
  reload and the preserved sign-in destination. Reference files are unchanged.
  The ledger was independently re-derived from the fresh browser artifacts:
  154 tests across six files passed.
- PASS: six real Chromium geometry/interaction cases, Arabic and English at
  393×852, 768×1024 and 1440×900. Each measures center/containment/hit target,
  opens requests by pointer and keyboard, and reloads the same saved city.
  These browser cases stub API responses and map imagery and use the repository's
  vendored Cairo/Inter fonts; they do not claim a live cloud or live OTP journey.
  The local browser is Chromium 152 because the Playwright CDN download was
  unavailable. CI retains its normal pinned Playwright browser configuration.
- PASS: the first-touch regression at 1440×900, executed in all three browser
  projects. It reproduces a partly clipped map inside the form's scrollport and
  verifies an in-country coordinate write without a focus-induced scroll jump,
  unchanged city, native control focus and keyboard map selection. Together
  with the six map-button cases, the final targeted browser run passed 9/9.
- The focused provider/admin/onboarding and authentication unit regressions
  cover pending-state separation, saved-location restoration, stale-cache
  recovery, mutation/GET races and terminal versus transient errors. Final
  full-suite counts and workflow links are recorded in the PR acceptance body.

The existing required `integration-e2e` job runs the new
`provider-work-area-change.integration.spec.ts` with `RUN_DB_INTEGRATION=1`.
The final CI gate depends on that job. The browser spec runs in the default
three-project Playwright matrix. No tests, checks or protection rules are disabled.
Local checks are not a substitute for final-head CI/CodeQL acceptance.

## Rollback

Keep the additive migration and review history when rolling back a frontend
regression; the new API continues enforcing approval. Prefer fixing forward
for an API regression. An older API permits direct area edits, so a backend
rollback requires an explicit plan to keep those writes closed; do not silently
restore the old bypass. Do not drop the history table or reset the database as
an application rollback.

## Coordination

One branch/PR contains this feature and its demonstrated map/session defects.
Backend ownership covers contracts, schema/migration and API integrity;
frontend ownership covers registration, settings, review queue and their tests;
integration ownership covers the map, provider shell, feed cache, browser
geometry and acceptance evidence. An independent review checked approval
integrity, cache races and release-source bindings before PR submission.
