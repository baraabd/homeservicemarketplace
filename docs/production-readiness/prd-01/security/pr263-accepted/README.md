# PR #263 — accepted source, merge and lifecycle evidence

**Source acceptance: PASS. Integration: MERGED. Hosted acceptance: BLOCKED. Production decision: NO_GO.**

This evidence branch records the completed delivery after the merge. It does not change application code, move `develop` or `main`, deploy a service, or declare a release. The source documents at the tested commit correctly describe preparation; this dated packet records the subsequent result. All times below are UTC unless Stockholm is explicitly stated.

## Accepted identities

| Boundary                    | Identity                                                           |
| --------------------------- | ------------------------------------------------------------------ |
| Pull request                | [#263](https://github.com/baraabd/homeservicemarketplace/pull/263) |
| Accepted head               | `9394ab024d3446d2ba940fe677247f2d055f80d3`                         |
| Base                        | `84ee6861df8fa75a3cf05da1ed300e4e6635f65c`                         |
| Head and merge tree         | `89af2cdcf31b0883053364249eab58031701fc52`                         |
| Normal protected merge      | `c9a21f5f118ac89fe394eb856bf8dba328b7461c`                         |
| Merge time                  | 11 December 2026, 02:46:10 UTC / **03:46:10 Stockholm**            |
| Pre-merge capture           | 02:43:44 UTC                                                       |
| Independent root validation | 02:45:31 UTC                                                       |
| Pre-merge snapshot SHA-256  | `9b9d1308c9be8390f5916c719f3cfa1dd534cf4302eabaf4f5ecbc8b1d4cbb4d` |

The [receipt](merge-receipt.json) verifies the two expected parents, matching tree, protected `develop`, merged PR state and zero open PRs at the 02:46:22 readback. The normal merge did not bypass protection or rewrite history. Local preparation commit `863017af7c4418f4e7104107aa08a8d32c0b2f4d` passed normal hooks and has this same tree; GitHub publication used an expected-head fast-forward lease.

## Failures repaired

The old screenshot's five failed checks came from three primary causes on head `559bb3c6f27cd3fa90c4a1c113339a72e8d3c287`: a contact-less session-test user violated the real database constraint, a strict worker schema discarded S3 configuration required by the adapter, and R17-D expected nineteen cases after a twentieth had been added. R18 and the CI gate correctly failed downstream.

The fixture now supplies a scoped synthetic email. Both independent retention and dispute workers preserve the existing provider mode and the optional native AWS endpoint; the existing unknown-key, endpoint and TLS constraints remain. The R17-D guard requires all twenty cases and still rejects failures, skips and todos. Review also found administrator figures remaining visible after a background read returned 403; both affected panels now redact those figures until a successful read recovers.

Worker regression evidence includes eighteen failing cases against the old schemas and four failing native-AWS omitted-endpoint cases before the second correction; the final thirty-nine pass, including ten actual SDK constructions. Both new real-query-cache UI regressions failed against the original components, and the final two panel suites pass fourteen cases. These are repairs, not disabled assertions or increased timeouts. The [repair record](../PR263_REPAIR_AND_LIFECYCLES.md) preserves the initial failures and source references.

The complete security delivery also checks current administrator membership on twelve sensitive reads, preserves the one-statement parameterized session lookup and existing performance budgets, projects notification preferences into finite safe values, prepares a MinIO unsigned-trailer guard with actual-SDK compatibility, and closes the visual-fixture missing-pin bypass. The MinIO guard is not deployed and does not patch its upstream binary.

## Final candidate acceptance

The unchanged acceptance validator passed, followed by independent verification of all eleven latest applicable workflow families, forty successful Actions jobs, seven core artifacts and fifty-six artifact manifests. All forty-one current check contexts succeeded, including all thirteen app-bound branch requirements. The forty-second raw record is the preserved, superseded governance failure before PR metadata was updated to the final head; it is not concealed or counted as current acceptance. There were no manual CI reruns in this correction.

Official CodeQL check `149688588383`, published by app `57789`, succeeded with **zero annotations**. Its result is distinct from the inventory of existing branch alerts. The pre-merge branch/UI readback confirmed administrator enforcement, strict up-to-date branches, required PRs and resolved conversations, with force pushes and deletion disabled. The existing single-owner policy does not require an additional approval count.

| Executed scope                                | Final candidate result                                                                                                |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Default API                                   | 6,790 passed; 2,176 service-gated in that job                                                                         |
| API with actual PostgreSQL/Redis              | 8,857 passed / 461 suites; all 109 cases gated in this job mapped to passing dedicated jobs                           |
| Web unit/component                            | 3,799 passed / 286 files                                                                                              |
| Session SQL/standing and worker configuration | 10 and 39 passed, included in the API totals                                                                          |
| Retention and R20 storage                     | 29 and 46 passed, including independent local/S3 worker startup and shutdown                                          |
| Current administrator authority               | 20 passed; same session reads twelve endpoints, loses membership, receives 403, then regains access after restoration |
| Disputes/provider                             | Workspace 32, legacy disputes 23, provider operations 48, bid closure 7; no failure/skip                              |
| Support and realtime                          | 14 HTTP/database, 2 real WebSocket/browser, 3 notification/mobile cases passed                                        |
| General browser matrix                        | 950 passed, 367 classified skips, zero failures                                                                       |
| Dedicated real-service browser work           | 146 successful executions, including intentional repeats                                                              |
| Joined R18 market lifecycle                   | **7/7**, source-bound, zero failure/flaky/skip                                                                        |
| NGINX ingress/process boundary                | 5 passing test entries (one parent plus four subtests), in addition to 514 control cases                              |
| R27 comparator                                | 52 passed; all three lanes retain existing budgets and dependency controls                                            |

**Counts overlap and must not be added as unique functions.** The detailed [execution summary](execution-summary.json), [actual database report](g1-api-report.json.gz), [R18 result](r18-cross-role.json), [R17-D database result](r17d-admin-ci.json) and [browser result](r17d-admin-browser-ci.json) retain the boundaries.

### Skips and browser limits

All 367 general-browser skips were classified. Of these, 279 project entries represent 93 real-service scenarios; every scenario was matched by file, line and title to a passing final-source dedicated execution. The remaining 88 are excluded viewport variants of 44 scenarios that passed at their intended viewport. The excluded variants themselves were not run. There are no unclassified entries within that set.

Likewise, all 109 cases gated in the general PostgreSQL/Redis job were matched to the dedicated storage, retention, worker, financial-runtime and real-browser jobs. This does not turn CI provider captures into real external transactions. See [browser classification](BROWSER_SKIP_CLASSIFICATION.md), its [machine-readable map](browser-skip-classification.json), the [original case mapping](browser-gated-cases.json.gz) and [database gate mapping](g1-gated-coverage-map.json).

Execution uses Chromium and its declared desktop/tablet/mobile sizes. It does not certify Safari/WebKit or Firefox. R18 seeds an already-approved provider; actual administrator onboarding approval is tested separately. The combined evidence is not one uninterrupted hosted onboarding-to-real-payment journey. Opt-in or ignored files outside the declared suites are not included in the 367 denominator.

## Verification of the merged source

The separate push capture completed at **03:09:49 UTC / 04:09:49 Stockholm** on merge `c9a21f5`. All **8 applicable verification workflows and 33 jobs** passed on attempt 1; there were **51 artifact manifests**. The Vercel CD workflow and its three jobs were skipped without executing steps. The branch and inventory remained stable throughout collection. The independent [root readback checks](post-merge/root-verdict.json) also passed.

This reproduced API 8,857, Web 3,799, storage/retention, administrator revocation and R18 **7/7** on the merge itself. The CodeQL Analyze workflow succeeded; no separate official CodeQL-app push check was emitted. Candidate official-app acceptance and the UI alert readback remain separate evidence. Thirty-one nonblocking Web lint warnings were retained; a review of the ten Hooks warnings found the separately corrected booking-notice race now published as PR #264. That follow-up is not part of this source's results. [Completed push record](post-merge/POST_MERGE_C9A21F5.md).

## Security inventory after integration

At the 02:53:07 completed UI readback, CodeQL **#44 was explicitly Fixed on `develop` by merge `c9a21f5`**. The default-branch inventory had two open medium alerts, #13 and #16, and no open High/Critical CodeQL finding. Both remaining alerts concern reviewed intentional asset/evidence file writes; they were not dismissed or suppressed. This is not a claim that no other vulnerability exists.

The older `main` branch still had four open alerts: High #44 and Medium #13, #16 and #23. No release promotion was performed. The source fix on `develop` must not be represented as protection already serving the production domain. [Branch-specific UI readback](security-readback.json).

## Hosted reality and production closure

The [Railway readback](hosted/HOSTED_REFRESH_2026-12-11_021250Z.md), captured 02:12:50, found ten offline service records and zero active deployments in each environment. PostgreSQL and MinIO native backup and schedule lists were empty. External backups are unknown. Eight retained volume metadata records matched the prior inventory; this is not data-integrity or restore evidence. The existing production patch remained staged and untouched.

The [Vercel readback](hosted/vercel-readback.md), captured 02:34:44, tied the production domain to `main/3a73ff52b7d19a67c6c30279ea31038c186abb27` and the staging domain to `develop/b95e6b9dff689bab5257183fccd3376a2de04245`. READY frontend metadata does not prove a working backend or a current deployed release.

Remaining closure requires a real independently restorable backup, a reviewed compatible immutable MinIO artifact and exercised guard, hosted PostgreSQL 18/Redis 8.2 compatibility, exact migration readback, aligned API/Web deployment, actual authorized WhatsApp and AI receipts, G3's seven evidence categories, and R34–R38/G4. Provider payouts remain distinct from subscription collection and require their own implementation if in launch scope. Terms/privacy were already approved; that closed decision is not reopened.

## Actionable remaining work

[PRODUCTION_REMAINING.md](PRODUCTION_REMAINING.md) gives the ordered operational checklist and exact G3/Wave 4/G4 requirements. It records both completed rollback documentation corrections and the still-unimplemented executable R36 path. No new approval is requested for repairs, normal merge or the already-approved legal texts.

## Reproducible evidence

`premerge-snapshot.json.gz` and `premerge-support.json.gz` contain the original byte-for-byte JSON captures. Decompression must match the original SHA-256 in [source-manifest.json](source-manifest.json). [root-verdict.json](root-verdict.json) records the actual pre-merge validation time; offline rechecking must use that recorded time explicitly and must not represent an old snapshot as fresh live acceptance.

The raw snapshot includes before/after PR, compare, workflow, job, artifact and official CodeQL metadata. It is not a replay of expired credentials or a replacement for live release validation. Raw CI logs remain available through the captured GitHub job links; only the bounded source/acceptance evidence necessary for review is retained here.
