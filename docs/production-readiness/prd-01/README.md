# PRD-01 — audit, accepted repairs and production register

**11 December 2026: PRs #261–#264 are merged. The latest corrected source is technically accepted; hosted production remains NO_GO.**

[النتيجة والسجل الموحد بالعربية](SUMMARY_AR.md) · [Machine-readable status](STATUS.json) · [Security PR #263 acceptance](security/pr263-accepted/README.md) · [Functional PR #264 acceptance](security/pr264-accepted/README.md).

## Owner update: no backups exist — first local preservation prepared

The owner has now confirmed that no backups exist and that the available source is local PostgreSQL/Docker. This supersedes the earlier unknown external-backup status. A database-only operator helper and Arabic media-preservation guide are prepared and independently reviewed; **no user-machine backup or restore has been executed**. The local Docker configuration also has no persistent restricted-files mount, so preserve the existing API container and actual identity-document directory before recreation. See [local preservation](local-preservation/HSM_Local_Preservation_AR.md), [owner report](local-preservation/OWNER_REPORT_AND_PREPARATION.json), and [preparation-only review](local-preservation/LOCAL_PREPARATION_REVIEW.json). This does not complete R36 or production acceptance.

## Current accepted source

PR #264 was normally merged into protected `develop` at **03:36:15 UTC / 04:36:15 Europe/Stockholm** as `83989c484dae4c53b0fce96735bb29738559b3d9`. Its tree `e33abb045a9b0b88f76e387382f5f2d9b5da9164` exactly matches accepted head `29eb861b89b5f1f0ab2c3497b640a3d59a0fa794`; its first parent is the accepted PR #263 merge `c9a21f5f118ac89fe394eb856bf8dba328b7461c`. The fresh post-merge readback recorded a protected branch and zero open PRs at 03:36:21 UTC.

All nine applicable candidate workflow families, thirty-seven Actions jobs and thirty-eight check contexts succeeded on their first attempts. The unchanged acceptance validator and independent extended review accepted seven core artifacts and fifty-five artifact manifests. All thirteen app-bound branch requirements were satisfied. The two additional path-filtered families that ran for #263 do not apply to #264's three Web component files; they were not disabled.

PR #264 cancels all animation frames and dismissal timers owned by a replaced, hidden or unmounted booking notice. The caller passes the booking ID so that notices with identical text remain distinct. Seven new regressions failed against the original component; all ten focused cases and all 3,806 Web tests passed after correction. Full Web lint has zero errors and thirty retained warnings; no rule was weakened to hide them.

PR #263 had already passed its separate eleven-family, forty-job and forty-one-current-check acceptance, then eight push workflows and thirty-three jobs after its merge. Its source, alert and operational observations remain separately dated in its immutable packet.

The repair resolves the session fixture constraint, both independent S3 workers, the exact R17-D count and retained administrator figures after failed reads. The complete package also revokes stale admin reads on twelve routes, preserves the parameterized session-query budget, hardens preferences and visual asset pins, and prepares MinIO ingress containment and compatible SDK requests. See [repairs and lifecycles](security/PR263_REPAIR_AND_LIFECYCLES.md).

The audit/evidence branch is based on the completed merge. It updates this register after acceptance without changing the tested application source, moving either release branch or deploying services. Preparation records at the source commit retain their historical CI_REQUIRED state; the final packet supersedes that status with observed results.

## What execution proved

| Scope                               | Final candidate result                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| API with actual PostgreSQL/Redis    | 8,857 passed / 461 suites; all 109 cases gated in this job mapped to passing dedicated jobs |
| Web unit/component                  | 3,806 passed / 286 files                                                                    |
| General browser matrix              | 950 passed, 367 classified skips, zero failures                                             |
| Dedicated real-service browser work | 146 successful executions, including intentional repeats                                    |
| R18 market lifecycle                | 7/7 passed, source-bound, no failed/flaky/skipped case                                      |
| Current administrator authority     | 20/20 passed, including live membership removal/restoration                                 |
| Storage/retention                   | 46/46 and 29/29 passed, including independent process coverage                              |
| R27 comparator                      | 52/52, existing budgets and dependency controls preserved                                   |
| Candidate official CodeQL           | Success, zero annotations, publisher verified                                               |

Counts overlap and are not additive. The 367 generic-browser skips comprise 279 project entries for 93 real-service scenarios, all matched to successful dedicated execution, and 88 excluded viewport variants of 44 scenarios that passed at the intended viewport. Excluded viewport variants, other browser engines and ignored/opt-in files outside the declared suites are not accepted by those counts. The [coverage classification](security/pr264-accepted/browser-skip-classification.json) preserves the exact denominator.

Actual administrator onboarding approval has separate real-service coverage; R18 starts with a seeded prior approval. These suites do not create a single hosted onboarding-through-payment certification. CI provider captures do not establish actual WhatsApp receipt, external AI or genuine Stripe sandbox acceptance.

## Verification after the final merge

The separate push capture for `83989c484dae4c53b0fce96735bb29738559b3d9` completed at **04:00:49 UTC / 05:00:49 Europe/Stockholm**. All **eight verification workflow families and thirty-three jobs passed** on attempt one; fifty-one artifact manifests were verified. The accepted tree, both parents, protected `develop`, all thirteen expected-app protection contexts and the check inventory remained stable. The coordinator independently validated this packet at 04:01:30 UTC.

The current merge reproduced API 8,857, Web 3,806, the worker and storage regressions, administrator operations, 950 generic-browser passes with the same classified exclusions, and source-bound R18 **7/7**. The Vercel CD workflow and its three jobs were **skipped with zero steps executed**, so those records do not represent deployment. CodeQL Analyze succeeded; no separate official CodeQL-app check was emitted for the push. R27 has no push trigger and retains its separate accepted PR evidence. [Current post-merge packet](security/pr264-accepted/post-merge/POST_MERGE_83989C4.md), [root verification](security/pr264-accepted/post-merge/root-verdict.json).

## Security and hosted state

CodeQL #44 is explicitly **Fixed on `develop` by c9a21f5** after integration. Two medium alerts, #13 and #16, remain visible and reviewed as intentional bounded file writes. The older `main` branch still has High #44 and Medium #13/#16/#23. No alert was dismissed or suppressed. [Branch-specific readback](security/pr263-accepted/security-readback.json).

At **02:12:50 UTC**, both Railway environments had ten offline service records and zero active deployments. Native PostgreSQL/MinIO backup and schedule lists were empty. External backups were unknown at that readback; the owner's later confirmation is that no backups exist. Retained volume metadata is not proof of data integrity or restoration. The existing production patch is unchanged and remains staged.

At **02:34:44 UTC**, the production Vercel domain was bound to `main/3a73ff52b7d19a67c6c30279ea31038c186abb27`, while staging was bound to `develop/b95e6b9dff689bab5257183fccd3376a2de04245`. A READY frontend artifact is not a working or current backend. This delivery performed no hosted deployment, migration, volume operation or external application-provider request.

The MinIO guard is a tested compensating-control candidate, not an upstream binary fix or a deployed storage boundary. It still requires a reviewed retrievable immutable artifact, actual guarded-image construction, data/UID compatibility, independently verified backup and restore, and hosted network/TLS evidence. Preserve PostgreSQL 18/Redis 8.2 retained formats; CI 16/7 does not establish that compatibility.

## Production-branch protection still requires GitHub authentication

The final readback found `main` unprotected with no repository rulesets, while `develop` retains its existing protection. The owner UI was used to prepare a separate exact-`main` rule with the same thirteen app-bound checks, a required pull request, strict up-to-date status, conversation resolution and administrator enforcement, with force pushes and deletion disabled. The existing owner's zero-required-reviewer policy was retained.

Selecting **Create** reached GitHub's **Confirm access / sudo** page. The API at **04:09:31 UTC** still reports `main` unprotected at unchanged source `3a73ff52b7d19a67c6c30279ea31038c186abb27`. **The new rule is prepared but not saved.** The preserved browser page requires the user's GitHub authentication before this operation can finish. No password is requested in chat, no protection was bypassed, and no source was promoted. [Exact prepared policy and readback](main-protection-pending-2026-12-11.json).

## Unified completed and remaining work

| Area                                | Completed                                                             | Required closure                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Audit and sprint inventory          | 73 named entries and 31 legacy groups reconciled                      | This is an inventory count, not 73 accepted sprints or a completion percentage                                         |
| PR repairs and protection           | #261–#264 accepted and merged; normal 13-check protection enforced    | Merged-source push verification passed; hosted evidence remains required                                               |
| Core Admin/Provider/Seeker behavior | Source, component, real-service and joined market-lifecycle evidence  | One aligned hosted candidate and actual provider receipts                                                              |
| G1/G2                               | Historical acceptance and ancestry retained                           | Historical evidence does not certify later hosted changes                                                              |
| G3                                  | Integrated financial source and isolated runtime tests                | Seven mandatory categories remain NOT_RUN; genuine sandbox and approved immutable plan/refund inputs                   |
| R34–R38                             | Plans and reserved ownership exist                                    | 58 runtime/test paths absent: reconciliation, joined certification, recovery, hosted load/security and release closure |
| Provider payouts                    | Truthful unavailable behavior and decision boundaries                 | Separate payout/withdrawal authority if in launch scope                                                                |
| Terms/privacy                       | Approved under `HSM-LEGAL-OWNER-2026-11-29-01`                        | Do not reopen obsolete legal draft approval; financial policy is separate                                              |
| Storage and operations              | Resource inventory, prior startup/shutdown evidence and recovery plan | Restorable backup, compatible secure storage, migration readback, runtime health, alerting and rollback                |

The R34–R38 start barrier in the repository remains **G3 acceptance, publication and assigned ownership**. No work is relabelled to evade that gate. The missing original Sprint12 forty-seven-point scope also prevents a defensible N/47 completion claim.

## Evidence index

| Record                                                                                 | Purpose                                                                                             |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Final PR #264 packet](security/pr264-accepted/README.md)                              | Latest source, booking-notice regression, fresh candidate acceptance and exact merge identity       |
| [Final PR #263 packet](security/pr263-accepted/README.md)                              | Accepted source, raw compressed snapshots, root verdict, current execution and remaining boundaries |
| [PR #263 receipt](security/pr263-accepted/merge-receipt.json)                          | Merge identity, exact parents/tree, protection and open-PR readback                                 |
| [Final lifecycle review](security/pr263-accepted/FINAL_LIFECYCLE_REVIEW.md)            | Independent role-to-role coverage review and exact browser exclusions                               |
| [Railway refresh](security/pr263-accepted/hosted/HOSTED_REFRESH_2026-12-11_021250Z.md) | Current offline state, preserved resources and backup limits                                        |
| [Vercel refresh](security/pr263-accepted/hosted/vercel-readback.md)                    | Actual custom-domain deployments and source provenance                                              |
| [Security readback](security/pr263-accepted/security-readback.json)                    | Fixed High #44 on develop and unresolved branch-specific alerts                                     |
| [PR #261 acceptance](PR261_ACCEPTANCE.md) / [receipt](pr261-merge-receipt.json)        | Earlier compiler, media, dependency and acceptance repairs                                          |
| [PR #262 integration](security/pr262-integration.json)                                 | Earlier audit publication and reviewed resource-UUID false positive                                 |
| [Sprint audit](SPRINT_AUDIT.md) / [73-entry register](sprint-audit.json)               | Named source/test evidence, historical acceptance and gaps                                          |
| [Protection readback](protection-applied-2026-12-10.json)                              | Saved original rule, actual branch API and REST access limits                                       |
| [Staging acceptance plan](STAGING_ACCEPTANCE_PLAN.md)                                  | Existing-resource sequence and source/migration/health requirements                                 |
| [MinIO preservation plan](storage-recovery/MINIO_RECOVERY_PLAN.md)                     | Artifact identity, security and gated independent restore                                           |
| [Earlier hosted continuation](HOSTED_CONTINUATION_2026-12-10_1542Z.md)                 | Shutdown chronology and preserved data-resource identities                                          |
| [Earlier recovery](STAGING_RECOVERY_2026-12-10.md)                                     | Retained-data startup and native backup entitlement refusal                                         |

The owner-confirmed absence of backups makes the first local database/media preservation and isolated restore the immediate operational step. The prepared main-branch rule still requires GitHub re-authentication and live verification before release. An independent encrypted backup destination and a separate hosted restore target also remain unresolved. Then prove recoverability, accept compatible secure storage, restore staging, align migrations/API/Web, run the real hosted journeys and external-provider acceptance, close G3, execute R34–R38 and issue an explicit G4 verdict. The production decision remains **NO_GO** until those concrete conditions are evidenced.

