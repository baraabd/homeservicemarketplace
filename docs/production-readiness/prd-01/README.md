# PRD-01 — Repository audit and production acceptance register

**Date:** 10 December 2026 (Europe/Stockholm).

**Repository:** [baraabd/homeservicemarketplace](https://github.com/baraabd/homeservicemarketplace).

**Release decision:** **NO-GO — production acceptance remains blocked.**

The requested PRD-01 audit has produced a source-backed sprint register, repaired
PR #261, and inspected the actual hosting environments. Local verification of the
repair passed. Its independent GitHub checks must be evaluated on the final head;
this evidence package does not turn a pending workflow into acceptance. Both
Railway environments were offline at inspection, and significant financial,
recovery and final-release evidence remains outstanding.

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
R27 selector passed in all three lanes and began new measurements. Some required
browser and service workflows were still executing when this package was prepared. The live
[PR #261 checks](https://github.com/baraabd/homeservicemarketplace/pull/261/checks)
and the final acceptance capture govern the later result, not this interim count.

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
| Hosted user journeys                                   | **NOT RUN** against the offline hosted stack                                                                             |

Focused totals overlap the full suites and must not be added as unique coverage.
The default API suite does not prove PostgreSQL, Redis, S3, ClamAV, SMTP or external
provider operation. Current-head CI and actual hosted evidence retain their own
acceptance obligations.

## Unified status and remaining closure

| Area                    | Evidence established                                                                             | Remaining closure                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Sprint inventory        | S01–S10, R01–R38, G1–G4, K01–K10, three AI increments and eight corrective deliveries reconciled | Each implemented capability still needs the applicable current-candidate and hosted evidence                                              |
| PR #261                 | Demonstrated compile/merge defects repaired and published; full local verification passed        | Complete unchanged current-head remote acceptance and effective repository enforcement before integration                                 |
| G1 / G2                 | Historical accepted manifests and checked ancestry                                               | They do not certify new changes or a hosted deployment                                                                                    |
| G3 / subscription money | R29 and G3 source already integrated; R30–R33 implementations present                            | Seven mandatory categories remain `NOT_RUN`; genuine Stripe sandbox and approved immutable refund/consequence evidence are absent         |
| R16 payouts             | Decision/guard material exists                                                                   | Provider payout/withdrawal authority is unimplemented; subscription collection is a separate capability                                   |
| R34–R38                 | Preflight, ownership and handoff records exist                                                   | All 58 reserved runtime paths are absent: reconciliation, joined certification, recovery, hosted load/security and release closure remain |
| Terms / Privacy         | Current versions are `APPROVED`, approval `HSM-LEGAL-OWNER-2026-11-29-01`                        | Do not re-open the obsolete draft approval blocker; separate financial policy inputs remain                                               |
| Hosted topology         | Existing Vercel/Railway resources and valid API DNS/TLS identified                               | Restore the existing offline stack and align migration/API/Web release identities                                                         |
| Live AI / WhatsApp      | Adapter code and production WhatsApp setting names exist                                         | AI key/model absent in both APIs; staging WhatsApp configuration and authorized receipt tests are outstanding                             |
| Operations              | Source observability/recovery foundations exist                                                  | Actual backup restoration, alert delivery, hosted load/security and rollback evidence are outstanding                                     |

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
2. **No serving hosted API or dependencies.** Both Railway environments show
   zero active deployments and all ten service records offline. Both public API
   readiness routes return Railway's 404. The production web shell returning
   200 is not an application success. The reason and actor behind the December 9
   coordinated shutdown were not established.
3. **Data/release restoration proof.** Existing volumes remain listed, but their
   recovery was not tested. Before new migrations, establish backup/restore and
   read the actual migration history. Historical staging migration logs prove
   86 migrations were processed on December 9; the #261 candidate has 88.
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

| Order | Concrete action                                                    | Evidence that closes it                                                                                                                                                     |
| ----- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Finish exact-head #261 checks and effective repository protection  | Fresh complete acceptance capture, official zero-annotation CodeQL, policy readback, current base and unresolved-thread check                                               |
| 2     | Restore existing staging dependencies without replacing volumes    | Healthy PostgreSQL 18, Redis 8.2, MinIO, ClamAV, Mailpit and storage TLS edge; verified retained roles/namespaces                                                           |
| 3     | Establish a recoverable baseline, then release one accepted source | Restorable backup, migration checksums, two new forward migrations, canonical access references, API readiness/source, then matching Web                                    |
| 4     | Run customer/provider/admin and external-provider acceptance       | Persisted request-to-completion, onboarding/review, maps/work-area, private images, support queue/closure, OTP receipt, live Arabic/English AI and denial/recovery evidence |
| 5     | Close G3 and implement the outstanding final capabilities          | Authentic financial evidence and approved policies, R34 reconciliation, R35 joined certification, R36 restore/rollback, R37 hosted load/security, R38 package               |
| 6     | Produce one explicit release verdict                               | Same source/tree and migration/API/Web identities, applicable gates, approved flags/scope, rollout and post-release/rollback evidence                                       |

The expected restored steady state is seven serving services. Bootstrap and
migration jobs are one-shot services; acceptance does not require all ten to
remain online. The existing production staged patch is preserved and must be
reconciled before production changes. No production deployment or real provider
request was performed by this audit.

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
