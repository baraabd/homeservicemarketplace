# Corrective source acceptance

> **Post-merge update, 11 December 2026:** PR #263 is technically accepted and merged as `c9a21f5f118ac89fe394eb856bf8dba328b7461c`. CodeQL #44 is fixed on `develop`. [Final acceptance packet](pr263-accepted/README.md) records the source-bound results and remaining hosted gates. The later booking-notice correction [PR #264](pr264-accepted/README.md) is also accepted and merged as `83989c484dae4c53b0fce96735bb29738559b3d9`. **The text below is the preserved preparation/history record; its CI_REQUIRED statements are historical, not the current PR state.**

Status at preparation: **CI_REQUIRED; HOSTED_NOT_ACCEPTED**.

Normal source hooks and the final PR checks must bind to the actual published head. This record distinguishes local preparation from remote acceptance. Source commit identity and final CI links belong in the PR metadata and its immutable acceptance packet; a pre-commit document cannot truthfully contain its own final commit hash.

## Local preparation

| Check                                          | Observation                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Toolchain                                      | Node 24.21.0, pnpm 10.32.1; frozen-lockfile install and normal prepare hooks completed.                                                                                                                                                                                                                                                                        |
| Compilation                                    | Prisma generation, database/API builds and API typecheck completed on the preparation tree. Final modified source is checked again before publication.                                                                                                                                                                                                         |
| Focused administrator regressions              | Five suites, 94 tests passed, including eleven new fixture cases. These controller fixtures do not replace the real database revocation test.                                                                                                                                                                                                                  |
| Preference and session/guard unit checks       | Three suites, 44 tests passed; the preference suite contains 18 cases. Counts overlap with the full API run and must not be added as unique coverage.                                                                                                                                                                                                          |
| Storage artifact/readback rejection checks     | 34 tests passed. These compare declarations; their result explicitly does not authenticate provenance, deploy, execute network probes or verify restoration.                                                                                                                                                                                                   |
| Full API run without required test environment | 351 suites passed, three failed during imports because the fresh worktree lacked required `DATABASE_URL`/`JWT_ACCESS_SECRET`; no assertion failed. This was an invalid local setup, not an accepted run.                                                                                                                                                       |
| Corrected full API run                         | Synthetic test-only required environment was supplied. 6,755 tests passed, one timed out, 2,176 were gated/pending; 353 suites passed, one failed, 123 pending. Do not describe the full run as green.                                                                                                                                                         |
| Single failed-suite diagnosis                  | The original stream-ownership suite was rerun once, alone, under the same runtime and unchanged five-second timeout: all three tests passed; the previously timed-out case took 5 ms. Original evidence shows no ENOENT or uncaught stream error. Scheduling contention is a plausible explanation, not a proven root cause. The original failure is retained. |
| Real PostgreSQL/Redis and NGINX                | Not available in the local executor. New database and actual NGINX process tests are wired into the existing remote required jobs; no local pass is claimed.                                                                                                                                                                                                   |

The visual-fixture pin helper also passed all seven network-free subprocess regressions. Real source bytes and the complete reviewed pins pass; missing, empty, corrupt, unrelated and mismatched inventories fail without overwriting assets.

The actual-SDK storage suite passed six cases. It captures the installed serializer, checksum middleware and signer at an inert transport, independently verifies the SigV4 signature, checks exact MinIO upload bytes and the preserved default-provider trailer behavior, and confirms source-stream destruction when the transport refuses before consumption. It asserts an HTTPS target but performs no TLS handshake or real storage request.

## First published-head feedback and correction

The first candidate `7463b213070fe18447c34126294d0600826215f2` executed the actual
Linux NGINX boundary successfully: five Node test entries (one parent and four
subtests), zero failed/skipped/cancelled, using NGINX 1.28.3. The four subtests
proved request rejection/forwarding, startup tamper refusal and removal of both
services when either child dies. This is the real proxy/process fixture, not a
guarded-image build or a live MinIO volume trial.

That candidate was nevertheless **not accepted**: official CodeQL check
`149410567123` reported one new medium annotation, alert
[#49](https://github.com/baraabd/homeservicemarketplace/security/code-scanning/49),
`js/http-to-file-access`, on the fixture's request-data journal. Its green check
conclusion did not satisfy the unchanged zero-annotation acceptance rule.

The correction removes unnecessary request data from disk. The journal now stores
only a fixed literal observation marker, which preserves the assertion that denied
requests never reach the backend. Request/signature/byte checks remain in memory.
No alert is dismissed, no query is suppressed, and no assertion or acceptance
threshold is relaxed. The corrected head must repeat applicable CI, including the
real NGINX controls and the official zero-annotation result; first-head results do
not substitute for final-head acceptance.

## Required final-source evidence

The 11 December continuation diagnoses the three primary CI failures on
`559bb3c6f27cd3fa90c4a1c113339a72e8d3c287`, repairs both independent S3 workers,
and removes retained administrator figures after failed reads. Its exact-count
correction increases R17-D to twenty without relaxing failure/skip conditions.
See [PR #263 repair and lifecycle review](PR263_REPAIR_AND_LIFECYCLES.md) for the
original job links, red/green regressions and coverage boundaries. These repairs
must be executed together on the next actual published head before integration.

- All latest applicable workflows/jobs, every required check and the official CodeQL app result must pass against the actual candidate, with a fresh stable snapshot and unchanged acceptance validator.
- The real database job must execute the new session-join, current-admin revocation and preference HTTP regressions. A gated skip does not accept them.
- R27 must retain the existing budgets and dependency controls. No limit is increased to make the new guard pass.
- Both platform control jobs must run the artifact checker; the Linux control job must execute a real NGINX process and network test. Missing NGINX is a failure.
- The storage SDK regression must use the installed serializer/signing middleware and inspect the actual outgoing request. An options-object assertion alone is insufficient.
- Secret scans cover both history and the exact source tree. No exception is added for a real credential.
- After normal integration, verify the default-branch CodeQL finding state separately. A clean candidate check does not retroactively close an old alert.

## Hosted gate remains open

This delivery does not provide reviewed MinIO artifact provenance, a guarded image build, a mounted-volume trial, a native backup entitlement, an independently verified restore, hosted migration readback, actual WhatsApp/AI receipts, live financial evidence or the final production release decision. Preserve those distinctions even if every source check passes.
