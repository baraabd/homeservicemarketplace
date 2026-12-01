# Provider onboarding: production incident, repair and release gate (2026-12-01)

## Verified incident, not an inferred browser problem

Railway production API logs between 13:23 and 13:29 UTC on 2026-12-01 include
`market.registry.missing`, setting `platform_supported_markets`, and
`DEPENDENCY_UNAVAILABLE`. The user independently reproduced:
- `GET /v1/me/provider/onboarding/markets` -> HTTP 500
- `PATCH /v1/me/provider/onboarding/steps/AVAILABILITY` -> HTTP 500
- `GET /v1/me/provider/profile` -> HTTP 403 (separate role/early-fetch issue)

These are *production* observations, not E2E test results. A failed PATCH cannot
complete a task; the hub must reflect server persistence, not visual input.

## Required operator remediation: market policy (data/config, not code)

The service intentionally fails **closed** when the reviewed setting is missing.
Do not add a client-side market list or let a provider choose an unauthorized
country. `packages/database/src/market-init.ts` has the audited, idempotent
KSA launch initializer. The production seed intentionally excludes development
markets. **Only after the operator has confirmed SA is the authorized production
market and has verified which environment/database the command targets:**

1. On a *secure, authorized shell* against the intended database, set
   `ALLOW_PROD_MARKET_INIT=true` **for this command only** and run:
   `pnpm --filter @homeservicemarketplace/database market:init:ksa --dry-run`.
2. Review the output and country codes. If the registry is missing and the
   authorized country is SA, run the **same command without `--dry-run`**.
   `CREATED` or `UNCHANGED` is acceptable. Stop on `REFUSED_DIFFERENT`;
   never add `--replace` blindly.
3. For any *other country*, require explicit launch approval and a validated
   registry through `PUT /v1/admin/settings/platform_supported_markets`.
   Device GPS coordinates in Göteborg/Sweden are **not approval** to enable SE.
4. Verify `GET /v1/me/provider/onboarding/markets` returns the authorized,
   enabled markets on an authenticated provider session; verify no new
   `market.registry.missing` events, then re-save availability and assert a
   persisted update after reload. A 200 on `GET markets` alone is not proof
   that a new provider is eligible for the selected market.

The initializer audits setting changes in `PlatformSettingHistory` and
`AuditEvent`. Use the live production environment's database, not staging or
a local `.env` file by accident. Do **not** copy development's SY/SE/SA/CA seed
into production to make the error disappear.

## Changes in this pull request

- Upgrade initialises ProviderProfile contact from verified User.phoneNumber.
- Wizard reads and reconciles older provider contact, rejects spoofed edits from
  WhatsApp-verified accounts; the Basics phone is non-editable when verified.
- Permissions-aware geolocation automatically applies **already granted**
  browser location access when market settings are available. No permission
  prompt is triggered on mount; manual selection stays usable.
- A failed save keeps the unsaved edit in memory, but exposes an **explicit**
  leave-without-saving action. No successful-save claim for 500/409.
- Do not fetch the provider profile from the onboarding hub until rejection
  details actually require it (reduces premature 403 during role transition).
- Login's registration link forwards the provider theme, return intent and
  currently entered phone into the proper legal-consent+OTP signup route.
  **Unknown phone enumeration is not permitted**: login requests are neutral
  until successful identity verification. Do not query or expose existence
  based solely on a typed phone number.

## Acceptance matrix (must be evidenced, not assumed)

- [ ] API/web lint, TypeScript, unit tests pass on the PR SHA.
- [ ] API + database integration and Playwright Chromium pass against a controlled
      environment with supported market registry.
- [ ] Fresh authorized WhatsApp phone registration -> legal consent -> OTP ->
      session -> provider role upgrade/rotation -> six-step onboarding.
- [ ] Returning verified provider sees original number, cannot edit it or spoof
      via PATCH; first-time and legacy accounts both hydrate phone.
- [ ] WORK_AREA: granted permission auto-selects inside approved market; denied,
      prompt, unsupported and out-of-market never force bad coordinates.
- [ ] WORKING_HOURS: 3 days, 09:00-17:00 -> HTTP 200 PATCH, reload shows schedule,
      hub marks task complete; no duplicate or 500.
- [ ] Temporary 500/403/connection loss -> Retry/Keep editing/Return without
      pending changes -> usable navigation, no false 'Saved' state.
- [ ] Portfolio, service expertise, consent, review and submit: durable completion
      and correct persisted state on reload.
- [ ] Admin sees submitted provider for review and can act with documented audit.
- [ ] Staging verification and production release to intended domains, then real
      phone OTP and server-log acceptance; no deployment claim before these run.

## Repro commands (local with installed pnpm, DB and dependencies)

```bash
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/api typecheck
pnpm --filter @homeservicemarketplace/api test --runInBand provider.service.spec.ts
pnpm --filter @homeservicemarketplace/api test --runInBand provider-onboarding-wizard.service.spec.ts
pnpm --filter @homeservicemarketplace/web typecheck
pnpm --filter @homeservicemarketplace/web test -- BasicsTaskScreen.test.tsx ServiceAreaTaskScreen.location.test.tsx onboarding-exit.test.tsx
```

GitHub's `ci.yml` PR gate also runs API, web, real Postgres/Redis integration,
and Playwright browser suites; check those actual outcomes before merging.
