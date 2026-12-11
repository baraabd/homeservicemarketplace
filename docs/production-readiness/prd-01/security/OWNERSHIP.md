# PRD-01 critical security repair ownership

Mode A: integration and bug fixes. The user explicitly requested continued development and repair of serious vulnerabilities on 10 December 2026. This is a bounded corrective delivery against accepted source, not a declaration that G3 or R34–R38 is accepted.

- Branch: `fix/prd-01-production-hardening-20261210`.
- Initial base: `1a06dd7d3a8c3870ed6bcfddad72160bc31e19e8`.
- Initial tree: `15a2730ece1ec6d60673e141970dd500c93a976f`.
- Worktree: task-owned `homeservicemarketplace-hardening`.
- Coordinator: root; only the coordinator commits, publishes, integrates shared files or changes acceptance records.

## Exclusive storage writer

The delegated storage reviewer owns these exact paths:

- `infra/production/storage/minio/guard/Dockerfile`
- `infra/production/storage/minio/guard/nginx.conf`
- `infra/production/storage/minio/guard/start.sh`
- `infra/production/storage/minio/guard/README.md`
- `scripts/production/storage/minio-deployment.cjs`
- `scripts/production/storage/minio-deployment.test.cjs`
- `scripts/production/storage/minio-ingress.test.cjs`
- `infra/production/storage/minio/README.md`

The co-located guard must leave the storage process reachable only through a filtering listener, reject the advisory's unsafe request format, validate immutable artifact identities and fail closed. This is a temporary compensating control for an unpatched upstream, not a patched MinIO binary or hosted acceptance. Existing R20 test fixtures remain test-only. No existing volume is mounted by this work.

## Coordinator scope

- This ownership file and the security implementation, acceptance and rollback records in this directory.
- `docs/production-readiness/r18/ROLLBACK_RUNBOOK.md` and `docs/production-readiness/r28/ROLLBACK.md`: apply the already specified CR-001 warning that the current launcher always invokes migrations and cannot be used as an application-only rollback.
- `.github/workflows/staging-boundary.yml`: extend the existing controls jobs with the artifact checker tests and a Linux-only real NGINX process test; retain existing required check names and acceptance criteria.
- The application authorization writer's exact controller and regression-test list is recorded before its edits.

Every file has one writer. No schema, migration, commercial-policy, credential or account grant is implied. The work does not enable live payments, make provider verification decisions, invent recovery targets, or publish a production rollout. Required acceptance checks remain unchanged. Actual storage restoration and deployment still need their concrete artifact, backup and isolated-target evidence; code tests cannot replace them.

After the storage writer froze its delivery, the coordinator took the serialized
follow-up lease for `scripts/production/storage/minio-ingress.test.cjs` to resolve
CodeQL alert #49 on the first published head. Only a fixed request-count marker is
persisted; no request-controlled URL, header or payload is written to disk.

## Application authorization writer

The delegated application reviewer owns these existing controller paths:

- `apps/api/src/modules/admin/analytics/admin-analytics.controller.ts`
- `apps/api/src/modules/admin/financials/admin-financials.controller.ts`
- `apps/api/src/modules/admin/audit/admin-audit.controller.ts`
- `apps/api/src/modules/admin/category-applications/admin-category-applications.controller.ts`
- `apps/api/src/modules/admin/disputes/admin-disputes.controller.ts`
- `apps/api/src/modules/admin/users/admin-users.controller.ts`

Its regression scope is the existing `apps/api/test/e2e/admin-analytics-financials.e2e.spec.ts`, `admin-audit-notifications.e2e.spec.ts`, `admin-users.e2e.spec.ts`, `admin-disputes.e2e.spec.ts`, and `apps/api/test/integration/r17-admin-operations.integration.spec.ts`. Only actual touched files are delivery scope; unrelated tests remain unchanged. CurrentAdminGuard is reused. Category review writes retain their existing current verification permission check. No performance budget is increased.

## Additional coordinator source lease

- `apps/api/src/infrastructure/persistence/iam/session.repository.ts`
- `apps/api/test/integration/session-standing-lookup.integration.spec.ts`
- `apps/api/src/modules/disputes/workspace/workspace-preferences.service.ts`
- `apps/api/src/modules/disputes/workspace/workspace-preferences.service.spec.ts`
- `apps/api/test/integration/dispute-workspace-http.integration.spec.ts`

The narrow parameterized session/standing join preserves the existing return contract and per-request lookup, reducing Prisma's two statements to one so the new current-admin check fits the unchanged R27 limit. It does not change token-role semantics or introduce a positive cache. The preference response uses a finite boolean/language projection after the existing strict validation. Existing rejection behavior and the HTTP JSON contract remain.

## Storage SDK compatibility writer

The delegated application reviewer additionally owns:

- `apps/api/src/infrastructure/storage/s3-storage.adapter.ts`
- `apps/api/src/infrastructure/storage/s3-restricted-storage.adapter.ts`
- `apps/api/src/infrastructure/storage/s3-minio-unsigned-trailer.spec.ts`

The actual installed SDK emits the vulnerable unsigned-trailer marker for streamed uploads by default. Scope the compatibility option to the explicit MinIO provider mode, preserve other providers and source-stream cleanup, and test the actual serialized/signed SDK request through an inert transport. No credentials or real storage request are involved.

## Additional coordinator asset-input lease

- `apps/web/e2e/assets/vendor-prototype-assets.mjs`
- `apps/web/e2e/assets/vendor-prototype-assets.test.mjs`
- `.github/workflows/reusable-verify.yml`: run the network-free asset pin regressions before the existing web tests.
- `docs/production-readiness/prd-01/README.md`, `STATUS.json` and `SUMMARY_AR.md`: link this corrective delivery from the unified register and record the independently accepted #262 merge without changing historical #261 evidence.

Reject missing, empty or corrupt pin inventories by default. This is a bounded supply-chain-input correction for the visual fixture helper, with network-free subprocess tests. Do not refresh vendored files, change existing hashes, dismiss alerts or alter the PR acceptance validator.

## PR #263 failed-check repair, 11 December 2026

The user explicitly requested repair and normal protected integration of the open
pull requests, followed by cross-role lifecycle verification. The coordinator
continues from published head `559bb3c6f27cd3fa90c4a1c113339a72e8d3c287` in a clean
checkout; prior accepted deliveries are preserved.

The coordinator owns the session-standing fixture, `.github/workflows/ci.yml`,
and the acceptance/register records. The fixture must satisfy the existing user
contact-identity constraint. The R17-D exact expected count increases from 19 to
20 to include the new same-session authorization case; zero failures, skipped
cases and todos remain mandatory.

The delegated CI repair writer has an exclusive lease for:

- `apps/api/src/modules/provider/verification/retention/retention-worker.config.ts`
- `apps/api/src/modules/provider/verification/retention/retention-worker.config.spec.ts`
- `apps/api/src/modules/disputes/workspace/workspace-worker.config.ts`
- `apps/api/src/modules/disputes/workspace/workspace-worker.config.spec.ts`

These independent workers must provide the storage-mode setting now consumed by
their real S3 adapter. Preserve each worker's strict configuration projection,
the existing provider enum/default and all unrelated security boundaries. Test
real adapter construction without sending storage requests. The delegated backend
lifecycle reviewer remains read-only. Only the coordinator commits and publishes.

The frontend reviewer confirmed that a failed authorization refetch left cached
administrator KPI and financial-summary values visible. Its exclusive repair
lease is:

- `apps/web/src/app/components/admin/DashboardOverview.tsx`
- `apps/web/src/app/components/admin/DashboardOverview.test.tsx`
- `apps/web/src/app/components/admin/FinancialsSection.tsx`
- `apps/web/src/app/components/admin/FinancialsSection.test.tsx`

Hide sensitive values when their query fails without changing global
authentication or the shared query hooks. Regressions must use the real query
cache and HTTP mock transport to prove successful display, a forbidden refetch
with cached data retained, redaction, and authorized recovery. No hosted access
or live session is implied by these frontend component tests.
