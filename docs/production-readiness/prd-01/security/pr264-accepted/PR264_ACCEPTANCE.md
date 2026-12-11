# PR264: Snackbar lifecycle correction — acceptance

Head: `29eb861b89b5f1f0ab2c3497b640a3d59a0fa794`  
Base: `c9a21f5f118ac89fe394eb856bf8dba328b7461c`  
Tree: `e33abb045a9b0b88f76e387382f5f2d9b5da9164`  
Fresh capture: 2026-12-11T03:34:21Z, using the UTC clock tool.

The unchanged acceptance validator passed its six core workflow families and seven required artifact names. The extended inventory passed all nine applicable workflow families, all 37 Actions jobs, 55 artifact manifests and 38 current checks. All runs were attempt one. There were no failed, skipped or superseded check records. Official CodeQL result 149710456513 from app 57789 succeeded with zero annotations on this exact head.

Head, base, body, current protected develop, required app contexts and live run/check inventories were unchanged before and after the complete capture. PR264 was open, non-draft and mergeable at capture. This packet supports normal technical acceptance; merging authority and subsequent merge/push receipts remain separate.

## Source scope

Exactly three Web files changed: Snackbar.tsx, Snackbar.test.tsx and HomeScreen.tsx. The caller passes the existing booking identity so same-text notices remain distinct. The component owns cancellation of its display timeout, delayed exit and entrance frames, while reading the latest callback without extending the duration.

No workflow, acceptance validator, budget, API, database schema, dependency or scanner-policy file changed. All 18 workflow files retain their committed blobs. R23 and native workspace recovery exclude the three Web files through their changed-path filters. R27 remains applicable and passed.

## Workflow evidence

| Workflow                             | Run                                                                                       | Conclusion | Jobs | Artifact manifests |
| ------------------------------------ | ----------------------------------------------------------------------------------------- | ---------- | ---: | -----------------: |
| Authentication lifecycle acceptance  | [48703651796](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651796) | success    |    1 |                  1 |
| CI                                   | [48703651850](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651850) | success    |   22 |                 41 |
| CodeQL                               | [48703651691](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651691) | success    |    1 |                  1 |
| Production governance                | [48703651696](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651696) | success    |    1 |                  1 |
| R26 application security acceptance  | [48703651854](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651854) | success    |    1 |                  1 |
| R27 measured performance             | [48703651767](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651767) | success    |    4 |                  4 |
| Staging release boundary             | [48703651771](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651771) | success    |    4 |                  3 |
| Real application startup performance | [48703651776](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651776) | success    |    1 |                  1 |
| Web development startup              | [48703651728](https://github.com/baraabd/homeservicemarketplace/actions/runs/48703651728) | success    |    2 |                  2 |

## Execution evidence

Remote Web verification passed 3,806 cases across 286 files, including all 10 Snackbar cases, seven more cases than the earlier accepted source. Lint reports zero errors and 30 retained warnings: 21 fast-refresh exports, eight state updates in effects, one hook dependency. No lint rule was weakened.

Default API tests passed 6,790 cases; real Postgres/Redis passed 8,857. These totals overlap and must not be added together. The latter job gates 109 cases into dedicated service jobs. Checksum-verified current-head artifacts confirm session-standing 10/10, worker configuration 25+14=39/39, retention 29/29, Admin R17D 19+1=20/20 and independent outbox process 3/3.

R17-E provider surfaces passed 48/48; Provider My Bids closure passed 7/7. Admin real routes passed 23/23, and the source-bound R33 financial receipt is 3/3 with zero failed, flaky or skipped. R18 cross-role is exactly 7/7 with zero failed/flaky/skipped, and both aggregation and CI gate passed.

Generic browser execution passed 950 and skipped 367, plus six native-startup checks. Actual current-head logs account for every skip: 279 project instances correspond to 93 real-service scenarios, all independently matched against passing Phase5 executions (103 executions including stability repetitions). The other 88 are excluded viewport variants of 44 logical scenarios that passed at their intended viewport. The excluded variants themselves were not executed. No Playwright retry markers were found across the 37 captured job logs.

Actual Linux NGINX enforcement passed 514 controls and five guard parent/subtest entries, nginx 1.28.3, executable SHA256 `7d81c34e67c98d8ce47788ead6232446832d6778526e8830440027b474494bca`. R27 passed 52 checks against unchanged budgets, whose status remains `PROPOSED_AWAITING_OWNER_APPROVAL`.

## Boundaries and files

This packet is separate from PR263 head acceptance, the c9a21f5 push packet and the subsequent PR264 merge/push packet. Passing checks establish tested behavior and source identity, not absence of every possible defect. Existing CodeQL branch alerts are a separate inventory. Hosted deployment, restoration, live-provider payments, real WhatsApp delivery and production approval are not established here.

- `pr264-29eb861-snapshot.json`: canonical unchanged-validator snapshot.
- `pr264-29eb861-support.json`: complete applicable-family inventory, checks, branch readback and pagination receipts.
- `pr264-29eb861-verdict.json`: actual unchanged-validator result and snapshot hash.
- `execution-summary.json`, `web-verification.json`: nonadditive totals, remote Web proof and warning details.
- `critical-regression-results.json`: exact cases from checksum-verified current-head reports.
- `browser-skip-classification.json`: current generic/dedicated log crossmatch.
- `workflow-applicability.json`: complete diff and unchanged workflow/validator blob proof.
- `job-*.log`: all 37 successful Actions job logs.
- `verified-artifacts-initial.json`, `verified-artifact-r18.json`: archive checksum and extraction receipts.
- `evidence-manifest.json`: frozen file sizes and SHA256 hashes.
