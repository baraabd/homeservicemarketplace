# PR #264 — booking notification lifetime correction

**Technical acceptance: PASS. Normal protected merge: complete. Post-merge verification: PASS on merge `83989c4`, captured 11 December 2026 at 05:00:49 Europe/Stockholm (`04:00:49Z`). Hosted production: NO_GO.**

This separate functional follow-up came from the requested lifecycle review after PR #263. The review of thirty-one nonblocking lint warnings found a source-level notification race; seven new behavioral tests reproduced it before the repair. No rule was disabled to make the warning count fall.

## Source identity and scope

| Boundary                                     | Identity                                                           |
| -------------------------------------------- | ------------------------------------------------------------------ |
| Pull request                                 | [#264](https://github.com/baraabd/homeservicemarketplace/pull/264) |
| Published head                               | `29eb861b89b5f1f0ab2c3497b640a3d59a0fa794`                         |
| Base                                         | `c9a21f5f118ac89fe394eb856bf8dba328b7461c`                         |
| Tree                                         | `e33abb045a9b0b88f76e387382f5f2d9b5da9164`                         |
| Normal-hook local commit with identical tree | `f8365abb72e1802af58976f28afe85e2b438c4ba`                         |
| Protected merge into `develop`               | `83989c484dae4c53b0fce96735bb29738559b3d9`                         |
| Merge time                                   | 11 December 2026, 04:36:15 Europe/Stockholm (`03:36:15Z`)          |

Only three files change: `Snackbar.tsx`, its test, and the HomeScreen call that passes the current booking ID. No backend, migration, external-provider, shared hook, dependency or acceptance-control change is included. [Publication record](publication.json).

The [merge receipt](merge-receipt.json) verifies the expected PR head, both merge parents, protected `develop`, the identical accepted tree and zero open pull requests at `2026-12-11T03:36:21Z`. That is a dated observation. It is not a prediction about future pull requests or a deployment receipt.

## Defect and resulting behavior

The original Snackbar cancelled its outer display timeout but left its delayed exit timeout and entrance frames running. A second booking could replace the message while `visible` stayed true. When the old 320 ms exit completed, its callback cleared the newer booking notice and its View booking action. Two bookings with the same provider can have the same text, so text is not an adequate notice identity. This affected notification presentation; the persisted booking remained available in the booking list.

The repaired caller supplies `bookedBookingId` as an optional internal `notificationId`. One lifetime closure owns both animation frames, the display timer and exit timer. Replacement, hiding and unmount revoke that closure and cancel its work. Manual and automatic dismissal share a guarded exit, and a separate ref tracks the latest callback without extending the display deadline on unrelated parent rerenders. Language changes and the existing accessible close button retain their behavior.

The coordinator independently reviewed the component, actual caller and assertions before publication. The complete [Hooks warning triage](LINT_TRIAGE.md) remains explicit about the other warnings and its source-reading limits.

## Local regression evidence

| Check                                         | Result                                                 |
| --------------------------------------------- | ------------------------------------------------------ |
| Original component with the added regressions | 7 new failures, 3 original passes, zero skips          |
| Corrected component                           | 10/10 passed, zero skips                               |
| Full Web typecheck                            | PASS                                                   |
| Touched-file ESLint                           | Zero errors; two existing set-state-in-effect warnings |
| Formatting and diff checks                    | PASS                                                   |
| Normal Husky/lint-staged hooks                | PASS; committed files equal tested bytes               |
| Pinned Gitleaks on the scoped commit          | No findings                                            |

The seven regressions cover manual and automatic replacement during the exit delay, same-text replacement before expiry, the latest callback without resetting duration, both unmount paths, and hide-reshow. These are actual React component and stateful booking-notice tests with fake timers; they are not themselves a hosted-browser or backend acceptance claim. [Original failures](snackbar-red.json), [corrected results](snackbar-green.json) and [local verification](local-verification.json).

## Accepted final-head CI

The fresh premerge snapshot was captured at `2026-12-11T03:34:21Z`. The unchanged acceptance validator and the coordinator's independent validation both passed with no errors. A further premerge readback at `03:36:00Z` retained the same source and successful checks. The final inventory is **38 successful checks, nine applicable workflow families, 37 successful Actions jobs and 55 artifact manifests**. All selected runs were attempt one. The official CodeQL result was successful with zero annotations on this head.

The nine families reflect the actual changed-path filters. R23 and native workspace recovery do not apply to these three Web-only changes. All 18 workflow files and the acceptance validator retain their prior blobs; no required check, budget or rule was weakened to reduce the inventory. See [workflow applicability](workflow-applicability.json), [independent acceptance](independent-verdict.json), [coordinator validation](root-verdict.json) and the [workflow table with provider links](PR264_ACCEPTANCE.md).

| Executed boundary                                                      | Final-head result                                                                                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Web verification                                                       | 3,806 passed across 286 files, including all 10 Snackbar cases; lint zero errors and 30 retained warnings                           |
| Default API / real PostgreSQL and Redis                                | 6,790 / 8,857 passed; overlapping totals, not additive. The respective jobs gate 2,176 / 109 cases into service-dependent execution |
| Session-standing / independent worker configuration                    | 10/10 and 39/39 passed                                                                                                              |
| Real retention / R20 storage                                           | 29/29 and 46/46 passed                                                                                                              |
| R17-D administrator / R17-E provider / provider bid pagination closure | 20/20, 48/48 and 7/7 passed                                                                                                         |
| Administrator real routes / R33 financial operations                   | 23/23 and 3/3 passed                                                                                                                |
| Support                                                                | 14 service cases, two WebSocket/browser cases and three notification/mobile cases passed                                            |
| R31 subscriptions                                                      | Four journeys and 20 screenshots passed                                                                                             |
| R18 connected customer/provider journey                                | 7/7 passed; zero failed, flaky or skipped; receipt bound to this exact published head                                               |
| Generic browser                                                        | 950 passed, 367 classified skips; six native-startup checks also passed                                                             |
| R27 performance                                                        | 52 passed against unchanged budgets; budget approval remains `PROPOSED_AWAITING_OWNER_APPROVAL`                                     |

These counts overlap. A focused subset, screenshot, repeated stability execution or artifact must not be added as another independent function. [Execution summary](execution-summary.json), [exact critical regressions](critical-regression-results.json), [Web/lint details](web-verification.json) and [R18 receipt](r18-cross-role.json) preserve the boundaries. The 30 remaining Web warnings are 21 Fast Refresh export warnings, eight state-in-effect warnings and one dependency warning; this is not a warning-free claim.

### All 367 browser skips accounted for

The current-head logs classify **279 project instances as 93 real-service scenarios**, each matched to an actual passing Phase5 execution. There are 103 matching executions because R05 deliberately repeats ten stability checks. The other **88 skips are excluded viewport variants of 44 scenarios**, all passing at their intended viewport. No distinct scenario in this skipped-entry set is wholly unexecuted, and none is unclassified. The 88 excluded viewport variants themselves remain unexecuted. This is Chromium coverage, not Safari/WebKit or Firefox certification. [Exact current-head classification](browser-skip-classification.json).

R18 drives request publication, provider discovery and bid, acceptance, messaging, start/completion and review through actual UI/API/database behavior. It seeds the prior provider-approval outcome; the administrative approval action is tested separately. It is not a single unseeded onboarding-through-payment-and-settlement certification.

## Durable evidence and provenance

- [Raw premerge snapshot](premerge-snapshot.json.gz) and [supporting inventory](premerge-support.json.gz) preserve the original bytes with deterministic gzip (`mtime=0`). They are not reformatted or rewritten after compression.
- [Raw evidence manifest](raw-evidence-manifest.json) fingerprints the complete 65-file, 16,885,246-byte collection, including job logs and downloaded archives. Large logs and archives are not duplicated in this scoped packet.
- [Provider log index](provider-log-index.json) maps all 37 job logs to their GitHub URLs, source identities, sizes and SHA-256 digests. [Initial artifact verification](verified-artifacts-initial.json) and [R18 artifact verification](verified-artifact-r18.json) retain provider checksums and extraction identities.
- [Source manifest](source-manifest.json) covers only this directory, excludes itself, and records original input digests separately from repository-formatted copies. For gzip files it records both compressed and decompressed identities.
- [Post-merge state](post-merge-status.json) now records the independently captured result for merge commit `83989c4`. The [separate post-merge packet](post-merge/README.md) contains the actual merge-source snapshot, both validations, current-source executions and artifact provenance. The original merge receipt retains its historical in-progress observation.

## Completed post-merge verification

The merge-source capture started at `2026-12-11T04:00:47Z` and completed at `04:00:49Z`; independent validation passed at `04:00:50Z` and the coordinator's separate validation at `04:01:30Z`. **Eight verification workflows and all 33 verification jobs passed.** The separate Vercel CD workflow and its three jobs were **skipped with zero executed steps**. The complete observation contains 36 push check records and 51 artifact manifests, with all selected runs on attempt one and protected `develop` stable at the merge source.

The merge-source Web tests again passed 3,806 cases, including all 10 Snackbar cases. R18 again passed 7/7 without failures, skips or flaky outcomes; the browser skip classification independently matched all 93 real-service scenarios to passing executions on this merge. These are new source-bound observations, not the premerge results relabelled.

The CodeQL Actions **Analyze** job passed; the separate official CodeQL-app push check was **NOT_EMITTED**. Its accepted PR result remains separate, and no new official push result is invented. R27 has no push trigger; its accepted premerge measurements retain their proposed-budget boundary. Skipped CD jobs establish no hosted rollout. Full details are in the [merge verification report](post-merge/POST_MERGE_83989C4.md), [independent verdict](post-merge/post-merge-verdict.json) and [coordinator verdict](post-merge/root-verdict.json).

## Production and review limits

This delivery establishes the bounded notification fix and the successful source acceptance above. It does not certify the absence of every defect, turn on a hosted service, authorize a financial policy, obtain live WhatsApp/AI/Stripe receipts or demonstrate data recovery. CodeQL's zero annotations here are the current PR result; historical branch alerts remain a separate inventory. R27 measurements do not approve the proposed budgets.

Railway restoration, safe MinIO artifacts and recovery, actual WhatsApp/AI receipts, financial G3 and dependent R34–R38/G4 remain open in the [unified register](../../SUMMARY_AR.md). Provider payout/withdrawal authority remains distinct from subscription collection and must be implemented and accepted if included in launch scope. Postmerge and hosted acceptance must stay bound to their own observed source and timestamps.
