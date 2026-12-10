# PRD-01 — Repository audit and production acceptance register

**Date:** 10 December 2026 (Europe/Stockholm).

**Repository:** [baraabd/homeservicemarketplace](https://github.com/baraabd/homeservicemarketplace).

**Release decision:** **NO-GO — production acceptance remains blocked.**

The requested PRD-01 audit has produced a source-backed sprint register, repaired
PR #261, and inspected the actual hosting environments. **Technical acceptance of
final head `1860f09c6695930bacc7dae8370cc6998b4e9a39` passed:** all eleven latest
workflow families succeeded, and the unchanged evidence validator returned no
errors. Effective branch protection still blocks integration. Both Railway
stacks were initially offline; later staging recovery brought PostgreSQL and
Redis back on retained volumes. MinIO also came online, but its unexpected
floating rebuild is explicitly unaccepted and needs a scoped stop and artifact
correction. Significant hosted, financial, recovery and release work remains.

This document is the coordinator's current record. The original source audit is
an explicitly preserved pre-repair snapshot. Existing sprint histories and
accepted source manifests have not been rewritten. PRD-01 is an audit and repair
delivery; it does not rename or close R38 or G4.

[STATUS.json](STATUS.json) is the machine-readable current disposition. It
overlays the original 73-entry snapshot with the later repair, verification and
operational outcome; it does not rewrite the historical snapshot's source identity.

## Read the evidence

| Record                                                                                                                                                                     | Purpose                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Final #261 technical acceptance](PR261_ACCEPTANCE.md)                                                                                                                     | Exact-head CI, artifact provenance, CodeQL and the preserved infrastructure-only rerun            |
| [Staging recovery update](STAGING_RECOVERY_2026-12-10.md)                                                                                                                  | Actual retained-data startups, unaccepted MinIO rebuild and native-backup entitlement refusal     |
| [Sprint audit](SPRINT_AUDIT.md)                                                                                                                                            | Human-readable reconciliation of delivered source, historical acceptance and remaining work       |
| [Sprint register](sprint-audit.json)                                                                                                                                       | All 73 named entries, source/test references, dependencies and 31 legacy archive groups           |
| [PR #261 repair report](https://github.com/baraabd/homeservicemarketplace/blob/1860f09c6695930bacc7dae8370cc6998b4e9a39/docs/ai-service-intake/MERGE_REPAIR_2026-12-10.md) | Merged-source defects, dependency remediation, preserved behavior and actual validation           |
| [Hosted inspection](HOSTED_READINESS_2026-12-10.md)                                                                                                                        | Actual Railway/Vercel state, deployment identities, health, backup and configuration observations |
| [Hosted observations](hosted-readiness-2026-12-10.json)                                                                                                                    | Sanitized platform metadata; no secret values                                                     |
| [Staging acceptance plan](STAGING_ACCEPTANCE_PLAN.md)                                                                                                                      | Concrete restoration order using existing services, volumes and version contracts                 |
| [Staging evidence](staging-plan-evidence.json)                                                                                                                             | Existing redeploy candidates, historical migration proof and compatibility gaps                   |
| [Repository enforcement](governance-evidence.json)                                                                                                                         | Current branch/ruleset observations and the separate administration-access limitation             |

The sprint audit's source links are pinned to its inspected commit, including
PR #261-only files. They do not imply those files are already on `develop`.
The documentation branch starts from `develop` and contains only this package;
the code repair stays in #261.

## Source identities and PR #261

| Boundary                                          | Exact identity                             |
| ------------------------------------------------- | ------------------------------------------ |
| Inspected `develop` / documentation branch base   | `9f9ed0acb5374312d31fd8d889475e198b605b53` |
| Inspected `main` / observed production web source | `3a73ff52b7d19a67c6c30279ea31038c186abb27` |
| Broken #261 merge inspected by the sprint audit   | `101fa590a13bf58afbdba077db61bbf740ca68f8` |
| Initial merge repair                              | `6294edca05413aaccf1fb76e8f01f172a6724360` |
| Dependency security follow-up                     | `0e30b8baa5fea123e5e572984fc8fa6d8daeb605` |
| Final repair with comparable performance controls | `1860f09c6695930bacc7dae8370cc6998b4e9a39` |
| Final repair tree                                 | `15a2730ece1ec6d60673e141970dd500c93a976f` |

The initial twelve-file repair reconciles the workspace storage-root contract, fixes
orphaned and mismatched test fixtures, restores portfolio availability hints and
bilingual recovery text, and retains exclusive upload ownership/cleanup.

Fresh security CI then found two MongoDB driver advisories. The supported upgrade
to Mongoose 9.13.4 / MongoDB driver 7.9.1 passed zero-finding audits and API
compatibility verification. A new 17-case real-schema suite covers the major
upgrade. The dependency graph remains confined to the Mongo stack; unrelated
resolution changes were removed. Both immutable R27 comparison controls now use
the same audited dependency bytes, preserving their recorded application runtimes.
Only the workflow's baseline pin/comment and control record changed. Selector
logic, security policy, performance budgets, migrations and rollout flags remain
intact. Each uploaded tree matched its locally verified tree, and the PR's Final
SHA metadata now points to the final published repair.

At the initial remote failure, the merged source had 22 API and 2 Web TypeScript
diagnostics. The initial repair cleared those diagnostics. The dependency
follow-up then cleared the actual remote dependency/container/security job, with
both dependency audits reporting zero at every severity. The final candidate's
R27 selector and all three measurement lanes passed, including the unchanged
budget comparison. All eleven newest workflow families then completed successfully.
The [final acceptance record](PR261_ACCEPTANCE.md) binds the captured PR metadata,
base/head/tree, official CodeQL result, jobs and artifact digests to that source.
Main CI needed one unchanged-source failed-jobs rerun after an isolated runner
package-provisioning failure; the successful rerun and original failure are both
retained. The PR is still open, because effective protection is a separate gate.

The two inspected branches have 137 develop-only and one main-only commit. The
main-only release merge has the same tree as its develop parent. This explains
the older deployed release; it is not evidence that the current candidate has
already been published.

## Verification actually performed

Exact runtime: **Node 24.21.0 / pnpm 10.32.1**, frozen dependency installation,
generated Prisma client and rebuilt database/contracts.

| Verification                                           | Observed result                                                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Complete Web unit run on the media repair              | **3,797 passed / 286 files**, zero failures or skips; Web source/dependency resolutions unchanged by the Mongo follow-up |
| Fresh complete default API run after dependency update | **6,727 passed / 353 suites**, zero failures; **2,164 cases / 122 suites** remain gated behind real services             |
| Governance regression suite                            | **632 passed**, zero failures or skips                                                                                   |
| Focused storage/HTTP repair checks                     | **136 passed / 7 suites**; included in the API total                                                                     |
| Focused portfolio/onboarding checks                    | **99 passed / 4 files**; included in the Web total                                                                       |
| Mongo compatibility and lifecycle                      | **34 passed / 3 suites**, including 17 real-schema cases; included in the API total                                      |
| Full-tree and production dependency audits             | Both passed with zero findings in all five severity categories                                                           |
| Independent R27 control builds                         | Both passed their own frozen offline install, Prisma generation, API build and typecheck; tracked sources unchanged      |
| R27 identity and workflow checks                       | **27 regression tests passed**; actual published controls passed the unchanged real-Git selector                         |
| API, Web and Web-E2E TypeScript                        | Passed                                                                                                                   |
| API and Web production builds                          | Passed; Web used an explicit test API origin                                                                             |
| Actual compiled storage doctor                         | Five subprocess scenarios passed, including root identity and diagnostic redaction                                       |
| Changed-source lint, formatting and diff checks        | Passed; normal commit hooks also passed                                                                                  |
| Local affected Playwright execution                    | **BLOCKED**: pinned Chromium download returned HTTP 403; 105 cases discovered, zero executed                             |
| Current-head remote workflow families                  | **11/11 SUCCESS**, 40 selected jobs, seven mandatory artifacts and 56 artifact manifests checked                         |
| Real PostgreSQL/Redis CI integration                   | **8,782 passed / 457 suites**, 109 cases / 18 suites skipped; overlaps the default API run                               |
| Current-head Web unit CI                               | **3,797 passed / 286 files**, zero failures or skips                                                                     |
| Built-SPA browser contract CI                          | **950 passed**, 367 existing skips; all **105 affected portfolio/public-profile cases** passed                           |
| Phase 5 real-browser/API CI                            | **146 successful executions across 19 invocations**, zero skips/failures; includes bounded repeats                       |
| Official CodeQL security result                        | **SUCCESS, zero annotations**, GitHub Advanced Security publisher verified                                               |
| Hosted user journeys                                   | **NOT RUN** against a restored, source-aligned hosted application                                                        |

Focused totals overlap the full suites and must not be added as unique coverage.
The default API suite does not prove PostgreSQL, Redis, S3, ClamAV, SMTP or external
provider operation. Dedicated current-head real-service jobs establish their
scoped CI evidence; the broad built-SPA browser job uses API fixtures. Neither
kind certifies hosted WhatsApp receipt, live AI, external financial rails or a
source-aligned production deployment.

## Unified status and remaining closure

| Area                    | Evidence established                                                                                                   | Remaining closure                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Sprint inventory        | S01–S10, R01–R38, G1–G4, K01–K10, three AI increments and eight corrective deliveries reconciled                       | Each implemented capability still needs the applicable current-candidate and hosted evidence                                              |
| PR #261                 | Compile/merge and dependency defects repaired; local and exact-head remote technical acceptance passed                 | Establish effective repository enforcement and perform a fresh pre-merge readback before integration                                      |
| G1 / G2                 | Historical accepted manifests and checked ancestry                                                                     | They do not certify new changes or a hosted deployment                                                                                    |
| G3 / subscription money | R29 and G3 source already integrated; R30–R33 implementations present                                                  | Seven mandatory categories remain `NOT_RUN`; genuine Stripe sandbox and approved immutable refund/consequence evidence are absent         |
| R16 payouts             | Decision/guard material exists                                                                                         | Provider payout/withdrawal authority is unimplemented; subscription collection is a separate capability                                   |
| R34–R38                 | Preflight, ownership and handoff records exist                                                                         | All 58 reserved runtime paths are absent: reconciliation, joined certification, recovery, hosted load/security and release closure remain |
| Terms / Privacy         | Current versions are `APPROVED`, approval `HSM-LEGAL-OWNER-2026-11-29-01`                                              | Do not re-open the obsolete draft approval blocker; separate financial policy inputs remain                                               |
| Hosted topology         | Existing hosting identified; staging PostgreSQL/Redis recovered on retained data; MinIO rebuild recorded as unaccepted | Resolve the MinIO artifact, backups and remaining dependency health, then align migration/API/Web identities                              |
| Live AI / WhatsApp      | Adapter code and production WhatsApp setting names exist                                                               | AI key/model absent in both APIs; staging WhatsApp configuration and authorized receipt tests are outstanding                             |
| Operations              | Source observability/recovery foundations exist                                                                        | Actual backup restoration, alert delivery, hosted load/security and rollback evidence are outstanding                                     |

The 73 entries are a coverage inventory, not 73 completed sprints. There is no
supported overall readiness percentage. The missing original Sprint 12
47-point scope prevents any defensible `N/47` completion claim.

## Immediate acceptance blockers

1. **Effective repository protection.** The current `develop` branch reports
   `protected=false`; repository rulesets return `[]`. The protection endpoint
   returns 403 to the active integration. Repository policy requires PRs,
   up-to-date CI/CodeQL/governance checks, resolved conversations, administrator
   enforcement and no force/delete/bypass. A green local policy test cannot
   activate those settings. An authorized administrative mechanism and policy
   readback are still required.
2. **No accepted hosted application.** Both API readiness routes returned
   Railway's 404 at initial inspection. The later staging recovery has three
   online dependencies and seven offline service records; PostgreSQL and Redis
   recognized retained data, but the new MinIO deployment rebuilt floating
   upstream dependencies and is not accepted. Stop only that new MinIO deployment
   through authenticated operator access, preserve its volume, and establish an
   immutable artifact. Production remains unchanged and offline. The old web
   shell returning 200 is not application acceptance.
3. **Data/release restoration proof.** PostgreSQL and Redis startup recognized
   retained data, but no backup restore was tested. Railway refused the staging
   PostgreSQL manual backup because the workspace is not Pro; no backup or plan
   change occurred. Use an authorized existing external backup mechanism or an
   owner-selected native entitlement before migrations. Historical staging logs
   show 86 migrations processed; current table statistics also estimate 86 rows,
   but exact names/checksums remain unread. The #261 candidate has 88 migrations.
4. **External acceptance inputs.** Staging needs an approved WhatsApp sender and
   authorized recipient accounts. Both APIs lack `OPENAI_API_KEY` and
   `OPENAI_MODEL`. Store secrets through the platform's secret controls; never
   place their values in this package or PRs. Protected staging and inbox access
   are also required for the real journeys.
5. **Compatibility and final scope.** Hosted data services use PostgreSQL 18 and
   Redis 8.2; current CI uses PostgreSQL 16 and Redis 7. Preserve retained-volume
   versions and prove compatibility. Complete the planned G3/R34–R38 obligations
   and any required R16 scope before declaring that release complete.

## Ordered handoff into production acceptance

| Order | Concrete action                                                               | Evidence that closes it                                                                                                                                                     |
| ----- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Read back effective protection and freshly recheck accepted #261 before merge | Fresh complete acceptance capture, official zero-annotation CodeQL, policy readback, current base and unresolved-thread check                                               |
| 2     | Resolve MinIO artifact and finish staging dependency restoration              | Healthy PostgreSQL 18, Redis 8.2, MinIO, ClamAV, Mailpit and storage TLS edge; verified retained roles/namespaces                                                           |
| 3     | Establish a recoverable baseline, then release one accepted source            | Restorable backup, migration checksums, two new forward migrations, canonical access references, API readiness/source, then matching Web                                    |
| 4     | Run customer/provider/admin and external-provider acceptance                  | Persisted request-to-completion, onboarding/review, maps/work-area, private images, support queue/closure, OTP receipt, live Arabic/English AI and denial/recovery evidence |
| 5     | Close G3 and implement the outstanding final capabilities                     | Authentic financial evidence and approved policies, R34 reconciliation, R35 joined certification, R36 restore/rollback, R37 hosted load/security, R38 package               |
| 6     | Produce one explicit release verdict                                          | Same source/tree and migration/API/Web identities, applicable gates, approved flags/scope, rollout and post-release/rollback evidence                                       |

The expected restored steady state is seven serving services. Bootstrap and
migration jobs are one-shot services; acceptance does not require all ten to
remain online. The existing production staged patch is preserved and must be
reconciled before production changes. Three staging dependency redeploys were
attempted; no application or production deployment, new migration, plan upgrade,
or live application-provider request was performed. The recovery update records
which outcomes were accepted, rejected or blocked.

## Governance of this evidence package

This documentation delivery owns only `docs/production-readiness/prd-01/`. Its PR
has its own base/head and required checks; #261's passing tests do not count as
tests of a later documentation head. Only evidence serialization, references,
formatting and publication are being added here. Existing source contracts,
historical acceptances, workflow gates and policies remain intact.

Related policies: [merge policy](../MERGE_POLICY.md),
[parallel work policy](../PARALLEL_DEVELOPMENT_POLICY.md), and the unchanged
[acceptance collector](../../../.github/scripts/pr-acceptance.mjs). Even a
technical collector PASS does not certify effective branch protection or hosted
production acceptance.
