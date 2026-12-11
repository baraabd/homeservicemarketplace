# PR #263 repair and cross-role lifecycle review

Date: 11 December 2026, Europe/Stockholm. Reviewed source:
`559bb3c6f27cd3fa90c4a1c113339a72e8d3c287`; integration base:
`84ee6861df8fa75a3cf05da1ed300e4e6635f65c`.

**Preparation status: corrected source requires final-head CI and protected
integration. Production remains NO_GO.** Historical passing subsets below do not
accept the failed candidate or a later candidate. Final source identity, CI
results and merge receipt must be bound in the PR acceptance packet.

## Failed checks and resulting repairs

The five failed checks in [CI run 48620210091](https://github.com/baraabd/homeservicemarketplace/actions/runs/48620210091)
had three primary causes. The R18 and CI aggregate checks correctly rejected
their unsuccessful prerequisites; neither aggregate needs a weakened condition.

| Failure                              | Evidence and consequence                                                                                                                                                                                                                                                            | Repair                                                                                                                                                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session-standing integration fixture | [Job 149420116761](https://github.com/baraabd/homeservicemarketplace/actions/runs/48620210091/job/149420116761): 8,819 passed, ten failed during setup, 109 skipped. The new user had neither email nor phone, violating `User_contact_identity_check`.                             | Supply a suite-owned synthetic email. Preserve the database constraint and all ten SQL-count, parameterization, session and standing assertions.                                                                 |
| Independent retention worker with S3 | [Job 149420117430](https://github.com/baraabd/homeservicemarketplace/actions/runs/48620210091/job/149420117430): 28 passed, one worker-startup failure. The adapter now reads `S3_PORTFOLIO_PRIVACY_MODE`, but the worker's narrow schema discarded it and its strict getter threw. | Preserve the existing `aws` or `minio` setting and `aws` default in the independent schema, with the same explicit clean MinIO endpoint rule. Keep strict configuration, TLS and retention approval checks.      |
| R17-D exact acceptance count         | [Job 149420117461](https://github.com/baraabd/homeservicemarketplace/actions/runs/48620210091/job/149420117461): twenty executed cases passed with no failures, pending cases or todos; the guard still expected nineteen. Later provider steps were consequently not executed.     | Require exactly twenty: seventeen admin HTTP/service cases, two user-restoration cases and one browser case. Preserve zero failed, pending and todo cases; run the later provider steps on the corrected source. |
| R18 and CI aggregates                | Jobs 149433269211 and 149433325612 rejected the failed prerequisites.                                                                                                                                                                                                               | No gate change. Every prerequisite must pass on the corrected source.                                                                                                                                            |

The official CodeQL result on the reviewed source was already successful with
zero annotations (check `149419189941`). That does not override execution
failures, accept a new head, or establish that historical default-branch alerts
are closed.

## Additional defects found during the requested audit

### The dispute maintenance worker had the same S3 startup defect

The second independent worker uses the same restricted-storage adapter and a
strict configuration getter. Its existing process test selected local storage,
so it did not expose the missing S3 mode. Its schema receives the same bounded
repair. No application-wide credentials or unrelated configuration are added.

Both worker regressions were first run against the original configurations:
**18 failed and 17 passed**. After repair, **35 passed, zero failed or skipped**.
Six cases construct the installed S3 adapter using the workers' actual narrow
parsed configuration and a strict getter: default AWS, explicit AWS and MinIO
for each worker. The remaining cases include invalid modes, endpoint validation
and preserved hardened-environment TLS requirements. These unit tests send no S3
or database requests; the built-worker real-service job remains required.

Independent review then found a related supported-configuration gap: native AWS
may omit the custom endpoint, but Zod omitted the optional property entirely and
the strict getter rejected that declared key. Four added construction cases
reproduced this failure. Both narrow return values now explicitly retain
`S3_ENDPOINT: undefined` when absent; unknown settings still fail. The final
combined result is **39 passed, zero failed or skipped**, including ten actual
SDK construction cases. Both regression rounds remain preserved.

When deploying against the guarded MinIO endpoint, configure the existing
`S3_PORTFOLIO_PRIVACY_MODE=minio` consistently for the API and independent S3
workers. AWS remains the default. A unit construction check does not prove a
hosted upload, TLS handshake, deletion, retained-volume compatibility or restore.

### Administrator summaries could display retained data after access was refused

The analytics and financial components displayed their last successful query
data after a background refetch returned 403. The server refused fresh access,
but cached KPI, financial-summary and currency metadata remained visible. Tables
and the chart's actual error branch already hid their rows/chart.

The components now hide sensitive summaries and derived revenue-series metadata
while their query is in an error state. They preserve the authenticated session,
the existing retry behavior and other query scopes. Regression tests use the
real QueryClient and an HTTP mock transport: successful display, a forbidden
refetch with old data demonstrably retained in the cache, redaction, and a
successful recovery. This is a stale-presentation repair, not a claim that the
server had allowed a new unauthorized read.

Both added regressions failed against the original components after observing
their rendered error state. The corrected complete component suites passed
**14 of 14 cases**, with zero failures or skips. Owned ESLint, full Web TypeScript
build checking and formatting passed. The first corrected test attempt exposed
an asynchronous test-observation assumption; its failure was preserved, the
tests were strengthened to await actual error/recovery rendering, and the
strengthened tests were again proved to fail against the original components.

## Lifecycle and integration evidence map

The frontend, API and contracts are in the same monorepo. The review traced
requests through the actual API wrappers, authorization, state transitions and
persistence. It also distinguished real-service tests from interface fixtures.

| Lifecycle                                                   | Evidence present and reviewed                                                                                                                                                                                  | Remaining acceptance boundary                                                                                                                                                                  |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration, OTP, session restoration and logout           | R04 lifecycle, real cookie browser/API tests and passwordless WhatsApp integration; role-specific destinations and account-scoped request cancellation.                                                        | External WhatsApp delivery is captured in application tests. A real authorized recipient receipt is still required on the hosted candidate.                                                    |
| Provider onboarding, identity, portfolio and admin review   | Real onboarding and admin-review suites cover autosave, correction, private previews, revision-aware approval, activation and subsequent work access. Identity approval is separate from application approval. | The end-to-end marketplace test seeds the approval outcome; the actual administrative approval is proved in separate suites. Hosted retained storage/antivirus must be verified independently. |
| Work area, market, currency and working hours               | R08–R10 real API/browser authority and durability suites; pending work-area requests do not replace the approved area; administrator decisions use the server revision.                                        | Launch catalog/market configuration and the hosted PostgreSQL/Redis versions require environment-specific acceptance.                                                                          |
| Catalog, specialized intake, drafts and request publication | Real intake scenarios cover bilingual publication, stale-tab conflicts, unsafe-answer refusal, six service families and mixed work items. R06 covers media ownership and publication.                          | Guided fallback is not a live AI-model receipt. Hosted object storage and provider configuration remain distinct.                                                                              |
| Request, bid, booking, messages, completion and review      | R07, R11, R12 and the seven-case R18 real UI/API/PostgreSQL journey cover the connected marketplace loop, one booking, persistence, fresh login and foreign-resource denials.                                  | Final corrected-head execution is mandatory. The historical passing receipt below is not acceptance of another head or of hosted deployment.                                                   |
| Support and resolution feedback                             | Real service-desk scenarios drive a customer, two staff members and Arabic mobile provider: assignment, queues, replies, handoff, resolution, rating and reopen.                                               | Fixture staff permissions are explicit setup. Production staff configuration and operational delivery remain separate.                                                                         |
| Notifications and realtime                                  | R17/R25 exercise account/experience-scoped notifications, unread totals, multiple replicas, reconnect and recovery.                                                                                            | The full hosted fault and load matrix remains open. Browser fixtures are not business-event delivery receipts.                                                                                 |
| Administrator operational authority                         | Current-membership HTTP regressions revoke access in the same OTP session across twelve sensitive reads; user, settings, audit, financial and review operations retain their actual guards.                    | UI role state alone is not authorization. The retained-summary defect identified above is repaired separately.                                                                                 |
| Disputes, private evidence and retention                    | Real HTTP/browser, PostgreSQL, S3 version and ClamAV jobs cover the workspace and evidence lifecycle; the S3 worker startup regression is explicitly corrected here.                                           | Final worker execution must pass. Production policy gates, immutable storage provenance and verified recovery remain open.                                                                     |
| Manual payments and subscriptions                           | R30/R31 real API/browser suites and R32/R33 integration cover implemented collection, receipt, entitlement and refund boundaries.                                                                              | G3's seven joint evidence categories are not accepted. The financial reconciliation provider remains explicitly unavailable; R34–R38 retain their existing start barrier.                      |
| Provider payouts/withdrawals                                | The wallet distinguishes booking values from collected payments and explicitly reports withdrawals as unavailable.                                                                                             | Payout authority is not implemented if required for launch; it is separate from subscription collection.                                                                                       |

### Observed passing marketplace loop on the failed candidate

[Phase 5 job 149422433559](https://github.com/baraabd/homeservicemarketplace/actions/runs/48620210091/job/149422433559)
emitted a source-bound R18 receipt at `2026-12-10T19:08:52Z`:
expected seven, passed seven, failed zero, flaky zero, skipped zero,
`accepted=true`, artifact `16444436957`, source
`559bb3c6f27cd3fa90c4a1c113339a72e8d3c287`.

The executed loop was: seeker publication, eligible-provider discovery and bid,
seeker acceptance creating one booking, mutual messages, provider start and
completion, one review and reputation persistence, then account switching and
foreign-resource refusal. The source explicitly seeds prior provider approval.
This passing subset did not make the R18 aggregate green and cannot replace the
corrected source's required execution.

## Completion and production boundaries

A read-only Railway refresh at **2026-12-11T02:12:50Z** found ten of ten services
offline and zero active deployments in each environment. PostgreSQL and MinIO
each reported zero native backups and zero schedules in both environments.
Eight retained volume records still matched the prior identity/mount/region/
capacity inventory; this is metadata continuity, not data or restore validation.
The production staged patch still had three changes and was left untouched.
External backups remain unknown. No hosted service or retained volume was
changed by this source repair.

- PR #261 and audit #262 were already normally merged; this continuation does not
  redo those accepted deliveries or alter their historical evidence.
- Original failures and the before/after regressions are retained. The final
  published head must pass all latest applicable workflows, required contexts,
  official CodeQL with zero annotations, the real workers, R27 unchanged budgets,
  and the source-bound R18 aggregate before a normal protected merge.
- A broad source review and automated acceptance cannot certify the absence of
  every technical defect. No additional critical backend defect was established
  in the reviewed lifecycle paths beyond the concrete failures recorded here.
- Source acceptance does not start offline hosted services, create a backup,
  verify a restore, approve a financial policy, obtain live WhatsApp/AI receipts,
  or certify the final production release. The existing PRD-01 register and G3
  dependencies remain the authority for those unresolved requirements.

See [source acceptance](ACCEPTANCE.md), [ownership](OWNERSHIP.md),
[the unified Arabic register](../SUMMARY_AR.md), and
[the prior sprint audit](../SPRINT_AUDIT.md).
