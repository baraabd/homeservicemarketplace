# PR263 merge: completed push verification

Source: `c9a21f5f118ac89fe394eb856bf8dba328b7461c`  
Tree: `89af2cdcf31b0883053364249eab58031701fc52`  
Capture: 2026-12-11 03:09:49 UTC (UTC tool clock; host timestamps are not used).

All eight applicable verification workflows completed successfully on their first attempt. Their 33 jobs passed. The separate Vercel CD workflow and its three jobs were skipped, with no executed steps. Current `develop` matched this merge before and after the complete capture and remained protected, with the same 13 required check contexts and expected apps. Strict/update-policy settings are not exposed by this branch endpoint; the parent's authenticated UI readback is separate.

This packet is separate from the accepted PR9394 head and follow-up PR264. It is not production approval.

## Workflow inventory

| Workflow                             | Run                                                                                       | Conclusion | Jobs | Artifact manifests |
| ------------------------------------ | ----------------------------------------------------------------------------------------- | ---------- | ---: | -----------------: |
| Authentication lifecycle acceptance  | [48700719882](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700719882) | success    |    1 |                  1 |
| Vercel continuous delivery           | [48700720008](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700720008) | skipped    |    3 |                  0 |
| CI                                   | [48700720293](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700720293) | success    |   22 |                 41 |
| CodeQL                               | [48700720083](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700720083) | success    |    1 |                  1 |
| Production governance                | [48700720031](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700720031) | success    |    1 |                  1 |
| R26 application security acceptance  | [48700720002](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700720002) | success    |    1 |                  1 |
| Staging release boundary             | [48700719989](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700719989) | success    |    4 |                  3 |
| Real application startup performance | [48700719987](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700719987) | success    |    1 |                  1 |
| Web development startup              | [48700719963](https://github.com/baraabd/homeservicemarketplace/actions/runs/48700719963) | success    |    2 |                  2 |

The snapshot contains every applicable run, all jobs and steps, 51 artifact manifests, 36 push check records, complete pagination receipts, the merge commit/parents/tree, and before/after source and check inventories. The source-trigger inventory checks all 18 workflow files byte-for-byte against the committed tree. R23, native recovery and R27 have no push trigger; five historical transfer workflows target another branch. No applicable develop push workflow is omitted.

## Runtime evidence

Default API tests passed 6,790 cases; Web unit tests passed 3,799. Real Postgres/Redis passed 8,857 cases. These totals overlap and must not be added together. The 109 cases gated in the latter job belong to dedicated service jobs.

Checksum-verified JSON artifacts directly confirm session-standing regression 10/10, worker configuration 25+14=39/39, retention 29/29, Admin R17D 19+1=20/20, and independent outbox process 3/3. The R18 real cross-role receipt is 7/7 with zero failed, flaky or skipped cases on this exact merge SHA. Both R18 aggregation and the final CI gate passed.

Generic browser execution passed 950 and skipped 367, plus six separate native-startup checks. The current push logs independently account for all skipped cases: 279 are 93 real-service scenarios repeated over three generic projects; all 93 match actual passing Phase5 executions. The other 88 are intentionally excluded viewport variants; the corresponding 44 logical scenarios passed at their intended viewport. The excluded variants themselves were not executed. Exact matching keys and source log hashes are preserved.

Linux staging reran the actual NGINX guard successfully: 514 controls and five guard parent/subtest entries, nginx 1.28.3, executable SHA256 `7d81c34e67c98d8ce47788ead6232446832d6778526e8830440027b474494bca`.

## Boundaries and remaining work

The Analyze CodeQL Actions job passed. No separate official CodeQL-app check was emitted for this push, so none is invented. The prior PR's official check and the independent authenticated branch alert readback are separate evidence.

The source still reports 31 nonblocking Web ESLint warnings (21 fast-refresh exports, eight state updates in effects, two hook dependencies), with zero lint errors. Exact file/line/rule details are preserved. A narrowly scoped Snackbar functional follow-up, PR264, is undergoing separate review and acceptance; this packet does not contain its changes or results.

All Vercel CD jobs were skipped because the source gate did not enable the develop deployment path. This observation does not infer whether the enable variable was absent or false. No hosted deployment, live-provider payment, real WhatsApp delivery, data recovery or production approval is established by these checks.

## Files

This checked-in edition retains the selected reports below and the original snapshot as `post-merge-snapshot.json.gz`. The manifest inventories the original full local collection, including job logs and downloaded reports; it is a fingerprint record, not a claim that every listed raw log is embedded here. Raw job logs remain linked through their GitHub run/job metadata. Decompression must preserve the original snapshot SHA-256 `9be33a5cec46de2b13be7c702e2bf33d718d95966a832623e824014af6a6f510`.

- `post-merge-snapshot.json`: complete fresh observation and validation results.
- `execution-summary.json`: nonadditive execution totals and limitations.
- `critical-regression-results.json`: exact cases from checksum-verified JSON artifacts.
- `browser-skip-classification.json`: exact current push log crossmatch.
- `workflow-applicability.json`: source-trigger inventory and blob proof.
- `nonblocking-warnings.json`: lint-warning details.
- `job-*.log`: decoded logs for all 33 successful verification jobs.
- `verified-artifacts-initial.json`, `verified-artifact-r18.json`: downloaded archive checksum receipts.
- `evidence-manifest.json`: SHA256 file inventory of the frozen packet.

Metadata correction (2026-12-11 03:13:11 UTC): the derived execution-summary key is `r17eProvider`, matching the R17-E provider surfaces in the workflow. The earlier label `r17eSeeker` was incorrect. Its 48 passing cases, all raw observations, and the complete snapshot bytes/hash are unchanged.
