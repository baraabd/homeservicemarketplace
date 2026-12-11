# PRD-01 security corrective delivery — 10 December 2026

> **Post-merge update, 11 December 2026:** PR #263 is technically accepted and merged as `c9a21f5f118ac89fe394eb856bf8dba328b7461c`. CodeQL #44 is fixed on `develop`. [Final acceptance packet](pr263-accepted/README.md) records the source-bound results and remaining hosted gates. The later booking-notice correction [PR #264](pr264-accepted/README.md) is also accepted and merged as `83989c484dae4c53b0fce96735bb29738559b3d9`. **The text below is the preserved preparation/history record; its CI_REQUIRED statements are historical, not the current PR state.**

**Production decision: NO_GO.** This delivery repairs source-level authorization and storage-boundary defects. It is not a hosted rollout, a verified restore, or G3/R34–R38 acceptance. The initial source is the accepted #261 merge `1a06dd7d3a8c3870ed6bcfddad72160bc31e19e8`.

## Findings and resulting behavior

| Finding                                                                                                                                     | Repair                                                                                                                                                                                                                                                                                                    | Evidence still required                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An active token retained its admin role claim after the database membership was removed. Twelve sensitive read routes relied on that claim. | The existing `CurrentAdminGuard` checks current membership on every affected request. Financial, analytics, audit, category-application, legacy-dispute and role-list reads refuse a removed administrator immediately. Existing verification-write permissions remain intact.                            | Real AppModule/PostgreSQL test: same OTP session reads all twelve routes, membership is removed, `/auth/me` remains available, every sensitive read returns 403, then restoration reopens those reads.                                                               |
| Adding a current-membership check must preserve the R27 read-query budget. The old nested session/user lookup issued two statements.        | One narrow, parameterized `Session`/`User` join returns the same contract. Session ownership, JTI rotation, expiry, revocation and account standing still receive a fresh lookup. No positive authorization cache was added.                                                                              | Real SQL-event count, immediate revocation/standing tests, supplied-transaction test and unchanged R27 budgets.                                                                                                                                                      |
| CodeQL High #44 traces a request body through preference validation to the response.                                                        | The response and stored values are projected into a finite boolean and `en`/`ar` result. The pre-existing strict Zod schema already rejected markup and extra keys; the alert alone did not establish exploitable XSS.                                                                                    | New-head CodeQL plus real JSON/CSRF/anonymous/persistence regressions. Confirm default-branch alert state after integration; do not dismiss it merely because a PR check passed.                                                                                     |
| The observed MinIO module is affected by GHSA-9c4q-hq6p-c237; no fixed OSS module version is listed.                                        | A co-located NGINX candidate rejects the vulnerable unsigned-trailer request marker for all methods and paths. MinIO API/console bind only to loopback; the guard is the sole non-loopback listener. Immutable input checks and bundle integrity checks reject ambiguous artifacts and startup overrides. | Real NGINX process/network CI, reviewed immutable upstream/runtime artifacts, actual guarded-image build, data/UID compatibility, independently verified backup and isolated restore, hosted private-network and TLS readback. The upstream binary remains affected. |
| The installed AWS SDK sends streaming unsigned trailers for ordinary file streams by default.                                               | A MinIO-specific SDK compatibility change is part of this delivery; actual serialized requests must avoid the rejected marker while retaining SigV4 and verified HTTPS. Other providers retain their defaults.                                                                                            | Real SDK transport-capture regression and hosted API-mediated public/restricted upload and read journeys.                                                                                                                                                            |
| Two rollback runbooks advised the existing launcher for an application-only rollback even though it always executes migrations.             | Both runbooks now require a reviewed migration-free procedure compatible with the forward schema.                                                                                                                                                                                                         | Implemented and rehearsed recovery remains R36 work after its prerequisites. No new rollback flag or recovery acceptance is claimed.                                                                                                                                 |

## Visual fixture input correction

During review of CodeQL #13, the visual-fixture vendoring helper was found to accept new bytes without explicit opt-in when its pin manifest was missing, empty or corrupt. Missing pins now refuse a write unless the existing explicit first-time opt-in is set. Existing hash mismatch rejection remains; no vendored asset or recorded hash is refreshed.

Seven network-free subprocess cases cover missing, empty, corrupt and unrelated pin inventories, accepted exact bytes, changed upstream bytes and explicit initialization. This resolves the identified default-input gap. It does not claim the CodeQL network-to-file finding itself has disappeared; the script intentionally writes integrity-checked assets.

CodeQL #16 concerns the acceptance collector writing a GitHub JSON evidence report to the operator-supplied output path with mode `0600`. The remote data is serialized as JSON, not executed or used as the output path. The collector fixes the GitHub repository/API origin, rejects redirects and applies source-identity and acceptance checks. This intentional evidence capture remains unchanged; source review found no arbitrary execution or remote-controlled path in that flow. Both medium alerts remain recorded openly, without dismissal or validator changes.

## Verification records

- [PR #263 failed-check repairs and cross-role lifecycle review, 11 December](PR263_REPAIR_AND_LIFECYCLES.md)
- [Acceptance and remaining gates](ACCEPTANCE.md)
- [Security inventory observed before this change](github-alert-inventory.json)
- [Local execution counts and original evidence hashes](local-verification.json)
- [Exclusive ownership](OWNERSHIP.md)
- [Corrective rollback limits](ROLLBACK.md)
- [MinIO guard implementation and operational prerequisites](../../../../infra/production/storage/minio/guard/README.md)

The two medium CodeQL findings (#13 and #16) are reviewed separately; they are not silently dismissed or counted as resolved by the high-alert projection. Dependabot and secret-scanning inventories were observed as zero open findings, which does not establish that the repository contains no other vulnerability.

The required branch checks, scanner coverage, performance budgets and acceptance validator remain unchanged. No production secrets, target volumes, migrations, live payment rails or hosted account permissions are changed by this source delivery.

## Remaining production path

1. Accept this exact source through protected PR checks, including real database regressions, R27 and the storage process boundary.
2. Resolve the storage preservation decision with an actual restorable backup, a separate restore target and reviewed immutable compatible artifacts. Never rebuild a floating MinIO image against the only retained data copy.
3. Verify current hosted PostgreSQL/Redis major-version compatibility and migration lineage, then prove staging startup, private storage/TLS and the real Seeker/Provider/Admin journeys.
4. Supply authorized WhatsApp/AI provider configuration and test identities; capture actual receipts and fallback behavior. No local mock substitutes for these receipts.
5. Complete G3 and the dependent R34–R38 evidence, including reconciliation, recovery, hosted load/security and the final G4 decision. The unified sprint register preserves these blockers.

## Primary advisory

- [Maintainer security advisory](https://github.com/minio/minio/security/advisories/GHSA-9c4q-hq6p-c237)
- [Updated GitHub advisory](https://github.com/advisories/GHSA-9c4q-hq6p-c237)

The guard is a temporary compensating control described by the advisory, not a claim that the vulnerable upstream is patched.
