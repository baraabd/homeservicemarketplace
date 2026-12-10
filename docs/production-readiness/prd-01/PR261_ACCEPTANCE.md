# PR #261 — final technical acceptance

**Decision: technically accepted and MERGED.** PR #261 was normally merged into protected `develop` at **2026-12-10T17:28:38Z**, merge commit `1a06dd7d3a8c3870ed6bcfddad72160bc31e19e8`. Its tree is identical to the accepted head. Hosted production acceptance remains **NO_GO**; this merge is not an application deployment.

The [pre-merge snapshot](protected-refresh-20261210T172646Z-snapshot.json) was captured at 17:26:46.789Z; the coordinator independently ran the unchanged validator at 17:27:23Z before merging. All11 workflow families/40 selected jobs and the 13 required app-bound contexts passed. [The manifest](protected-refresh-20261210T172646Z-manifest.json), [root verdict](root-premerge-validation.json), [effective protection readback](protection-applied-2026-12-10.json) and [merge receipt](pr261-merge-receipt.json) establish the current integration result. The manifest's 17:28:55Z validation is a later offline revalidation of the frozen pre-merge capture. The detailed 14:07 capture below is preserved historical evidence.

## Exact source and capture

| Field                          | Verified value                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Repository / PR                | [baraabd/homeservicemarketplace #261](https://github.com/baraabd/homeservicemarketplace/pull/261)          |
| Final head                     | `1860f09c6695930bacc7dae8370cc6998b4e9a39`                                                                 |
| Current integrated base        | `9f9ed0acb5374312d31fd8d889475e198b605b53`                                                                 |
| Candidate tree / CI merge tree | `15a2730ece1ec6d60673e141970dd500c93a976f` — identical                                                     |
| CI merge commit                | `341392f8cd219f453b1f4fc11599620dbb749b9f`                                                                 |
| Captured                       | 2026-12-10T14:07:27.922Z / 15:07:27 Europe/Stockholm                                                       |
| Validator result               | Unchanged `.github/scripts/pr-acceptance.mjs`: PASS, zero errors                                           |
| Extended result                | 11 latest workflow families, 40 selected successful jobs                                                   |
| Artifact checks                | Seven mandatory core artifacts; 56 artifact manifests checked for source/run identity, digest and validity |
| Official security result       | GitHub Advanced Security `CodeQL`, check `149187211009`, success and zero annotations                      |

The collector exhausted pagination and re-read PR metadata, workflow attempts and the official security result after collection. Head/base and PR body remained unchanged; the base was integrated, mergeability was true and no review threads were returned. The coordinator independently re-read the final PR/CI/security result and executed the same unchanged validator against the captured snapshot.

[The complete selected-field snapshot](current-remote-final-snapshot.json) preserves the fields required to rerun the validator, including the exact PR body and artifact metadata. [The verdict and execution manifest](current-remote-final-verdict.json) includes workflow/job links, executed counts and rerun history. The snapshot SHA-256 is `ead37e290b4a8e75c823ab8df03eea7899166656487f4649a2fde5bfce48768f`. A dated JSON record is an observation, not a signature or a substitute for a fresh pre-merge check after source, base, settings or time changes.

## Latest workflow outcomes

| Workflow family                       | Attempt | Result      | Evidence                                                                                      |
| ------------------------------------- | ------- | ----------- | --------------------------------------------------------------------------------------------- |
| Authentication lifecycle acceptance   | 1       | **SUCCESS** | [run 48556050887](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050887) |
| CI                                    | 2       | **SUCCESS** | [run 48556050941](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050941) |
| CodeQL                                | 1       | **SUCCESS** | [run 48556050926](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050926) |
| Native development workspace recovery | 1       | **SUCCESS** | [run 48556051015](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556051015) |
| R23 synthetic alert delivery          | 1       | **SUCCESS** | [run 48556050795](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050795) |
| Production governance                 | 1       | **SUCCESS** | [run 48556050761](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050761) |
| R26 application security acceptance   | 1       | **SUCCESS** | [run 48556050611](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050611) |
| R27 measured performance              | 1       | **SUCCESS** | [run 48556051038](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556051038) |
| Staging release boundary              | 1       | **SUCCESS** | [run 48556050791](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050791) |
| Real application startup performance  | 1       | **SUCCESS** | [run 48556051033](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556051033) |
| Web development startup               | 1       | **SUCCESS** | [run 48556050708](https://github.com/baraabd/homeservicemarketplace/actions/runs/48556050708) |

## Executed coverage and its limits

| Scope                                      | Observed result                                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| API with real PostgreSQL and Redis         | 8,782 cases / 457 suites passed; 109 cases / 18 suites skipped                                       |
| Default API run                            | 6,727 cases / 353 suites passed; 2,164 cases / 122 suites service-gated                              |
| Web unit run                               | 3,797 cases / 286 files passed, no skips or failures                                                 |
| Built-SPA browser contract suite           | 950 passed, 367 existing skips, no failures or retries                                               |
| Affected portfolio/public-profile cases    | 105/105 passed: 35 each on desktop, tablet and mobile                                                |
| Separate development startup browser cases | 6/6 passed                                                                                           |
| Phase 5 real-browser/API executions        | 146 passed across 19 invocations, zero skips or failures; includes ten R05 bounded-repeat executions |
| Phase 5 visual/responsive/accessibility    | 108 browser cases passed                                                                             |
| Dependency audits                          | Full and production trees: zero findings at every severity                                           |

The integration run overlaps the default API run. Focused cases and the affected portfolio cases are subsets, and bounded repeats are executions rather than distinct capabilities; do not sum these figures as unique coverage. The large built-SPA browser suite uses existing API fixtures. Dedicated real-route/DB/storage/SMTP jobs provide their scoped real-service CI evidence. Neither set proves hosted WhatsApp receipt, live AI, authentic external financial acceptance or production deployment readiness.

## One infrastructure-only failed-jobs rerun

CI run `48556050941` attempt 1 failed while its Phase 5 runner installed Chromium prerequisites, before those browser journeys ran. The log showed missing Ubuntu package indexes and unavailable font packages. Another successful job on the same official image had normal Ubuntu indexes and installed the same pinned browser. This supports an isolated runner-provisioning diagnosis; application code was not changed to hide a failure.

The coordinator requested **one** failed-jobs rerun. Attempt 2 completed successfully: Phase 5, R18 aggregate and CI gate ran again. Nineteen prior successful jobs were carried forward with their original execution timestamps. The [first-attempt evidence](current-remote-runner-failure-1860.json) and original/final job mappings remain in the manifest. No installer logic, browser version, security gate, performance budget or test skip was changed for this rerun.

## Separate integration and production boundaries

The technical collector explicitly reports protection and hosted acceptance as `NOT_EVALUATED`. The PRD-01 [current status](STATUS.json) additionally records protection outcomes and hosting blockers. The earlier unprotected state was resolved by classic rule 87688379. The reopened saved UI shows the full required policy; the branch API confirms `protected=true`, enforcement for everyone and all 13 exact publisher bindings. Administrative REST detail still returns 403, so no synthetic REST response or automated protection-validator PASS is claimed. Empty rulesets are consistent with a classic rule. The normal merge was accepted with these protections active.

The [staging recovery update](STAGING_RECOVERY_2026-12-10.md), [sprint register](sprint-audit.json) and [acceptance plan](STAGING_ACCEPTANCE_PLAN.md) retain the operational, G3, R34–R38 and external-provider obligations. This technical PASS closes the demonstrated #261 repair/check failures; it does not close G4 or declare production ready.
