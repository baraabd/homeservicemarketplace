# PR #264 — source-bound verification after merge

**Push verification: PASS. Hosted production: NO_GO.** This packet records the actual push of merge commit `83989c484dae4c53b0fce96735bb29738559b3d9`, tree `e33abb045a9b0b88f76e387382f5f2d9b5da9164`. It is separate from the [premerge acceptance](../README.md) of head `29eb861b89b5f1f0ab2c3497b640a3d59a0fa794` and the historical [merge receipt](../merge-receipt.json).

The complete capture spans `2026-12-11T04:00:47Z`–`04:00:49Z` (05:00:47–05:00:49 Europe/Stockholm). The [independent push verifier](post-merge-verdict.json) passed at `04:00:50Z`; the [coordinator's independent validation](root-verdict.json) passed at `04:01:30Z`. Both bind the exact raw snapshot hash, source and tree. Protected `develop` and the 13 expected-app required contexts were stable across the capture. The branch endpoint does not expose strict/update policy; no new strict-policy observation is synthesized.

## Observed outcome

| Boundary                                                       | Actual result                                                                                                                                  |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicable verification workflows                              | Eight successful                                                                                                                               |
| Verification jobs                                              | 33 successful, all selected runs on attempt one                                                                                                |
| Separate continuous-delivery workflow                          | One skipped workflow; three skipped jobs; zero executed steps                                                                                  |
| Push check records / artifact manifests                        | 36 / 51                                                                                                                                        |
| CodeQL Actions Analyze job                                     | SUCCESS                                                                                                                                        |
| Separate official CodeQL-app push check                        | NOT_EMITTED; the accepted PR result remains separate                                                                                           |
| Web unit cases / Snackbar subset                               | 3,806 / 10 passed; overlapping counts                                                                                                          |
| Real PostgreSQL/Redis API cases                                | 8,857 passed; 109 gated in that particular job                                                                                                 |
| Session-standing / worker configuration / real retention       | 10 / 39 / 29 passed                                                                                                                            |
| R17-D admin / R17-E provider / provider bid pagination closure | 20 / 48 / 7 passed                                                                                                                             |
| R18 connected customer/provider journey                        | 7/7 passed, zero failed, flaky or skipped, source-bound to the merge                                                                           |
| Generic browser / skip classification                          | 950 passed, 367 classified skips: 93/93 real-service scenarios passed separately; 44/44 viewport-restricted scenarios passed at intended sizes |

The 367 browser skips consist of 279 project enumerations of 93 real-service scenarios and 88 excluded viewport variants of 44 scenarios. The excluded variants themselves were not executed. Counts overlap and are not additive. R18 seeds the earlier provider-approval outcome; the actual administrative approval is accepted in separate suites. Passing R18 is not a single unseeded onboarding-through-payment-and-settlement certification.

See the [workflow table and detailed report](POST_MERGE_83989C4.md), [execution summary](execution-summary.json), [current-source browser crossmatch](browser-skip-classification.json), [critical regression cases](critical-regression-results.json), [Web/lint report](web-verification.json) and [R18 receipt](r18-cross-role.json). The 30 remaining Web warnings are reported, not suppressed. No Playwright retry markers or nonzero flaky-summary records were observed in the 33 complete successful-job logs; intentional stability repeats are separate.

## Exact evidence and fingerprint scope

- [Raw snapshot](post-merge-snapshot.json.gz) preserves the original 1,078,916 bytes using deterministic gzip with `mtime=0`. Its uncompressed SHA-256 is `ca560fbdce771b6ff8b96127aee5dabccf5124fd7c3bfcbec367c5b809d7812d`.
- [Raw collection manifest](raw-evidence-manifest.json) is the immutable fingerprint inventory for the original **62 files / 15,846,149 bytes** collected by the CI reviewer. It predates the coordinator's later `root-verdict.json` and does not claim to cover that file or this formatted publication packet.
- The [parent source manifest](../source-manifest.json) covers the stored premerge and postmerge publication files, including the later coordinator verdict. It excludes itself and records original input hashes separately from formatted copies; gzip entries have compressed and uncompressed hashes.
- [Provider log index](provider-log-index.json) records URLs and fingerprints for the 33 successful job logs and the three zero-step skipped CD job records. Large raw logs and downloaded archives are not duplicated here.
- [Initial archive verification](verified-artifacts-initial.json) and [R18 archive verification](verified-artifact-r18.json) retain downloaded provider checksums, source binding and extracted-report identities. The smaller exact reports are stored alongside them.
- [Workflow applicability](workflow-applicability.json) binds the unchanged workflow blobs, complete source diff and actual push triggers. [Skipped CD records](cd-skipped-jobs.json) preserve their zero-step status.

## Limits

The CD source condition did not enable the develop deployment path; its skipped outcome does not distinguish an absent variable from a false one. These checks caused no hosted rollout. R27 has no push trigger, so its successful PR measurement and proposed budget approval remain separate evidence. Historical CodeQL branch alerts are a separate inventory.

No live-provider payment, real WhatsApp receipt, live AI-model receipt, retained-data recovery, financial G3 acceptance, dependent R34–R38/G4 closure or production authorization is established here. Passing automation is not a guarantee of no remaining defects. The original merge receipt is preserved exactly as observed before these push checks finished.
