# PRD-01 — Repository audit and production acceptance register

**Current decision: NO_GO for production; PR #261 repaired, technically accepted and MERGED.**

Date: **10 December 2026**, Europe/Stockholm. [الملخص العربي](SUMMARY_AR.md).

## Security continuation after the audit integration

The audit package **#262** was normally merged at **18:31:04 UTC / 19:31:04 Stockholm** as `84ee6861df8fa75a3cf05da1ed300e4e6635f65c`, after nine successful workflow families, 37 successful jobs and all 13 required app-bound checks. Its tree is identical to the accepted candidate. The original secret-scan failure was an individually reviewed resource-UUID false positive; its narrow historical baseline correction and successful rescans are preserved. [Integration receipt](security/pr262-integration.json).

The subsequent [security corrective delivery](security/README.md) repairs current-admin read authorization, preserves the session-query budget, hardens the notification response, prepares MinIO ingress containment and compatible SDK uploads, and closes the visual-asset missing-pin bypass. Its local preparation and pending final-source/hosted gates are recorded separately. **Prepared source is not production acceptance; the decision remains NO_GO.**

PR #261 was normally merged into protected `develop` at **17:28:38 UTC / 18:28:38 Stockholm**. The merge commit is `1a06dd7d3a8c3870ed6bcfddad72160bc31e19e8`; its tree exactly matches the accepted head `1860f09c6695930bacc7dae8370cc6998b4e9a39`. Classic protection rule 87688379 is active with all 13 required checks, exact publisher bindings and administrator enforcement. No protection bypass was used.

The repository audit and 73-entry sprint inventory are complete. This does not mean73 sprints are accepted. Both Railway stacks remain offline, and a newly established MinIO security issue, unverified recovery, external-provider inputs and G3/R34–R38 obligations prevent production acceptance.

[STATUS.json](STATUS.json) is the machine-readable current disposition. Historical source and runtime snapshots remain intact and are explicitly dated. This coordinator updates their current interpretation; it does not rewrite sprint history, rename R38/G4, or claim a release from documentation.

## Evidence index

| Record                                                                                                                                           | Purpose                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| [PR #261 acceptance](PR261_ACCEPTANCE.md)                                                                                                        | Repairs, exact-head CI, executed coverage and the preserved infrastructure-only rerun           |
| [Fresh pre-merge manifest](protected-refresh-20261210T172646Z-manifest.json)                                                                     | 17:26:46Z capture, all 11 workflow families,40 successful jobs,7 core artifacts and56 manifests |
| [Pre-merge snapshot](protected-refresh-20261210T172646Z-snapshot.json) / [root validation](root-premerge-validation.json)                        | Complete selected-field evidence and unchanged-validator PASS before merge                      |
| [Protection readback](protection-applied-2026-12-10.json)                                                                                        | Created saved rule, actual branch API, UI settings and separate REST access limitation          |
| [Merge receipt](pr261-merge-receipt.json)                                                                                                        | Normal expected-head merge, parents, source/tree and protected branch readback                  |
| [Sprint audit](SPRINT_AUDIT.md) / [73-entry register](sprint-audit.json)                                                                         | Source/test references, historical acceptance, remaining scope and31 legacy groups              |
| [Latest hosted continuation](HOSTED_CONTINUATION_2026-12-10_1542Z.md) / [metadata](hosted-continuation-2026-12-10-1542z.json)                    | Fresh17:22:56Z readback, shutdown chronology, preserved resources and fixed source bindings     |
| [MinIO preservation/security plan](storage-recovery/MINIO_RECOVERY_PLAN.md)                                                                      | Recovered image identities, advisory, irreversible-upgrade boundary and gated copy-restore plan |
| [Storage provenance](storage-recovery/minio-provenance-2026-12-10.json) / [required inputs](storage-recovery/minio-recovery-inputs.example.json) | Historical artifact evidence and explicit unresolved operational inputs                         |
| [Staging acceptance plan](STAGING_ACCEPTANCE_PLAN.md)                                                                                            | Existing-resource sequence, compatibility, backup/migration/API/Web identity requirements       |
| [Earlier staging recovery](STAGING_RECOVERY_2026-12-10.md)                                                                                       | Historical14:06Z startup, unexpected floating rebuild and native-backup refusal                 |
| [Initial hosted audit](HOSTED_READINESS_2026-12-10.md) / [metadata](hosted-readiness-2026-12-10.json)                                            | Original Railway/Vercel health, configuration-name and topology inspection                      |
| [Historical governance observation](governance-evidence.json)                                                                                    | Earlier unprotected/access-blocked state, now superseded by the applied-protection record       |

## Source identity and completed integration

| Boundary                                         | Exact identity                             |
| ------------------------------------------------ | ------------------------------------------ |
| Original audit's broken #261 source              | `101fa590a13bf58afbdba077db61bbf740ca68f8` |
| Actual documentation branch-start base           | `9f9ed0acb5374312d31fd8d889475e198b605b53` |
| Final accepted #261 head                         | `1860f09c6695930bacc7dae8370cc6998b4e9a39` |
| Accepted head and merge tree                     | `15a2730ece1ec6d60673e141970dd500c93a976f` |
| Accepted #261 integration (historical)           | `1a06dd7d3a8c3870ed6bcfddad72160bc31e19e8` |
| Unchanged inspected main / production web source | `3a73ff52b7d19a67c6c30279ea31038c186abb27` |

The initial repair removed22 API and2 Web TypeScript diagnostics and restored the storage-root, upload ownership/cleanup and portfolio recovery contracts. The security follow-up upgraded Mongoose to 9.13.4 and MongoDB driver to 7.9.1, with 34 focused cases including 17 new real-schema cases and zero dependency-audit findings. Independently built R27 controls use identical audited dependency bytes while preserving their application runtimes; performance selectors, budgets and samples were not weakened. Details remain in the [repair report](https://github.com/baraabd/homeservicemarketplace/blob/1860f09c6695930bacc7dae8370cc6998b4e9a39/docs/ai-service-intake/MERGE_REPAIR_2026-12-10.md).

The final live capture ended 17:26:46.789Z. Root independently validated it at 17:27:23Z, then merged 17:28:38Z. The child's 17:28:55Z verdict is offline revalidation of the frozen pre-merge snapshot. No test was rerun for this evidence refresh. The earlier failed-jobs rerun remains documented, including the original runner failure.

### Effective protection

The owner-authenticated UI created rule 87688379 and reopened the saved settings. PRs, up-to-date branches, resolved conversations, stale-approval dismissal and enforcement for administrators are required; force pushes and branch deletion are disabled. The single-owner approval count is zero, as prescribed by the existing policy. There are no bypass allowances created by this change.

The live branch API independently reports `protected=true`, enforcement for everyone,12 GitHub Actions checks bound to app 15368 and official CodeQL bound to app 57789. The administrative REST endpoint still returns403 to the connector. No administrative response was fabricated and the REST-specific protection validator is not claimed to have passed. Saved UI and actual branch readback are separate evidence.

GitHub's inspected Actions pages displayed no repository/environment variables or secrets; `HSM_STAGING_CD_ENABLED` and `HSM_PRODUCTION_CD_ENABLED` are absent. The current Vercel CD job therefore is not enabled by these settings. Railway staging API and migrator remain pinned to their historical commits. The merge did not authorize applying the existing production patch. Post-merge push CI is a separate release requirement and is not replaced by PR checks.

## Verification and limits

| Scope                                     | Executed result                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Web unit                                  | 3,797 passed /286 files, zero failures or skips                                                |
| Default API                               | 6,727 passed /353 suites;2,164 cases/122 suites service-gated                                  |
| Real PostgreSQL/Redis API CI              | 8,782 passed /457 suites;109 cases/18 suites skipped                                           |
| Built-SPA browser contract CI             | 950 passed,367 existing skips; all105 affected portfolio/public-profile cases passed           |
| Phase5 real-browser/API                   | 146 successful executions across19 invocations, including bounded repeats; zero failures/skips |
| Phase5 visual/responsive/accessibility    | 108 browser cases passed                                                                       |
| Exact-head workflows                      | 11/11 successful;40 selected jobs;7 required core artifacts and56 manifests verified           |
| Official CodeQL                           | Success, zero annotations, publisher identity verified                                         |
| Full and production dependency audits     | Zero findings at all severities                                                                |
| Hosted customer/provider/admin acceptance | NOT_RUN on a restored, source-aligned application                                              |

These totals overlap. Focused cases and bounded repeats must not be added as unique functional coverage. The large built-SPA browser suite uses API fixtures; separate real-service CI covers its declared routes/database/storage/SMTP scope. Neither proves hosted OTP receipt, live AI, authentic financial-provider behavior or production readiness. Detailed local and remote commands/results remain in the acceptance report.

## Unified completed/remaining register

| Area                        | Completed evidence                                                                                                              | Remaining closure                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| PRD-01 audit                | 73 named entries: S01–10, R01–38, G1–4, K01–10, three AI increments and eight corrective deliveries;31 legacy groups reconciled | Current runtime acceptance remains capability-specific; no defensible overall completion percentage                             |
| PR #261 and protection      | Repair, technical acceptance, effective13-check protection and normal merge completed                                           | Separate push/release evidence before deployment                                                                                |
| G1/G2                       | Historical accepted manifests and ancestry checked                                                                              | Historical acceptance does not certify later hosted changes                                                                     |
| G3/subscription collections | R29/G3 integrated; R30–33 source present                                                                                        | Seven required evidence categories NOT_RUN; genuine Stripe sandbox and approved immutable refund/consequence inputs absent      |
| R16 payouts                 | Decision/guard material present                                                                                                 | Provider payout/withdrawal authority remains unimplemented if included in launch; distinct from subscription collections        |
| R34–R38                     | Ownership/preflight/handoff documents exist                                                                                     | 58 of58 reserved runtime paths absent: reconciliation, joined certification, recovery, hosted load/security and release closure |
| Terms and privacy           | APPROVED versions with `HSM-LEGAL-OWNER-2026-11-29-01`                                                                          | Do not reopen obsolete legal draft approval; separate financial policy inputs remain                                            |
| Hosting                     | Existing services/volumes identified; previous retained-data startup and later clean shutdown evidenced                         | Both stacks now offline; restore accepted dependencies and align migration/API/Web identities                                   |
| Storage security/recovery   | Old/new final image digests recovered; affected module and REMOVED deployment established                                       | Safe copy/restore, retrievable approved artifact and security remediation before serving requests                               |
| Live AI/WhatsApp            | Adapter code and production WhatsApp setting names exist                                                                        | AI key/model absent in both APIs; staging sender and authorized receipt tests missing                                           |
| Operations                  | Source observability/recovery foundations exist                                                                                 | Actual backup restoration, alert delivery, compatibility, hosted load/security and rollback evidence                            |

The missing original Sprint12 47-point scope prevents any defensible N/47 completion claim.

## Hosted state and storage decision

At17:22:56Z, both Railway environments have ten offline service records and zero active deployments. The three newly restored staging dependencies received termination signals around 15:15:30Z. PostgreSQL completed its checkpoint; Redis synced AOF and saved RDB. MinIO deployment7b92 was removed at 15:15:31.494Z. The stop objective is observed satisfied; this continuation did not perform the removal. Actor and reason remain unknown. Volume identities/mounts/capacities and the existing production patch are preserved; that is not proof of byte-for-byte data integrity or restore readiness.

The unexpected MinIO rebuild resolved a module included in [GHSA-9c4q-hq6p-c237](https://github.com/advisories/GHSA-9c4q-hq6p-c237), a High-severity authentication-bypass/object-write advisory. No fixed OSS module is listed. An immutable pin alone would preserve that unresolved issue. The Nov12 cached binary's embedded module remains unknown; do not infer it from neighboring builds. No exploitation or data compromise was established.

The maintainer's [OSS-to-AIStor guide](https://docs.min.io/aistor/administration/upgrade-aistor-server/open-source-minio/linux/) describes migration as permanent and irreversible. No in-place migration was attempted. The reviewed route first preserves a complete encrypted copy, verifies restoration on an independent existing target, then evaluates a compatible immutable and remediated candidate or complete temporary ingress mitigation. No new resource or paid upgrade was performed.

Native PostgreSQL backup was previously refused because the workspace is not Pro; fresh backup lists remain empty. A running volume is not a backup. Exact database migration names/checksums are still unread: historical 86 migrations and estimated 86 statistics rows do not replace current readback. The accepted candidate has 88 migrations. Preserve PostgreSQL18/Redis8.2 retained formats; current CI16/7 coverage does not establish hosted-major compatibility.

## Next acceptance sequence

1. Establish an approved encrypted backup destination and independent existing restore target; preserve MinIO and PostgreSQL before further data changes.
2. Close the MinIO artifact/security/compatibility decision and prove all storage namespaces, permissions, versions and deletion/revocation semantics on copies.
3. Restore the existing dependency plane, prove PostgreSQL18/Redis8.2 compatibility, and verify exact migration history/roles/TLS.
4. Release one accepted source through the canonical migrator, API and matching Web, only after applicable push/release gates. Verify health and source identities.
5. Run persisted customer/provider/admin journeys, real WhatsApp receipt and live AI with approved secret-store configuration and test accounts.
6. Close G3 and implement/accept R34–R38, plus R16 if required by the agreed launch scope; produce one explicit G4 release verdict with rollout/rollback evidence.

Expected steady state is seven serving services; three bootstrap/migration jobs are one-shot records. Production's original staged patch remains unapplied. No new migration, application/production deployment, paid upgrade or live application-provider request was performed by this continuation.

## Package governance

The audit package is under `docs/production-readiness/prd-01/`. Its branch includes the accepted develop merge. A corrective follow-up also owns the single reviewed historical fingerprint in `.gitleaksignore` and its review in `docs/security/gitleaks-historical-baseline.md` section 18. The failed secret scan identified a Railway resource UUID, corroborated against provider observations. The current label is corrected; the exact historical occurrence is handled under the existing baseline policy. No rule, path coverage, scan range or blocking behavior is weakened, and history is preserved.

The documentation PR has its own final head and required checks; #261 evidence is not substituted for those checks. Reconstruction manifests distinguish recovered/reformatted records from original live snapshots. Runtime code, acceptance gates, source manifests and historical sprint records are unchanged by this documentation delivery.
