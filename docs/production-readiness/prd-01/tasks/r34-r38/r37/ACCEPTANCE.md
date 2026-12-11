# R37 source-control verification — 2026-12-11

**SOURCE_VERIFIED locally; real hosted acceptance NOT_RUN / BLOCKED.**

Base: `1ae0f17c5711fde4213a82ca200b7858030e511e`; branch:
`test/r37-hosted-acceptance-20261211`. Final commit/tree and exact published CI
runs belong to the coordinator's PR handoff. No test or source result in this
file grants G3/R37/G4 acceptance.

## Executed local checks

All commands use repository-pinned Node **24.21.0** and pnpm **10.32.1**.

| Command                                                                           | Result                                                                                                                               |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm install --offline --frozen-lockfile`                                        | Exit 0; isolated worktree install from the already populated shared package store; normal preinstall/Husky and contracts build hooks |
| `node --test scripts/production/hosted-acceptance/*.test.cjs`                     | **74 passed, 0 failed/cancelled/skipped/todo**, seven files                                                                          |
| `pnpm exec eslint scripts/production/hosted-acceptance --max-warnings 0`          | Exit 0, unchanged rules                                                                                                              |
| Prettier for the exact owned scripts, infrastructure, workflow and task documents | Exit 0; normal commit hook also formats staged files                                                                                 |
| `actionlint .github/workflows/hosted-acceptance-controls.yml`                     | Exit 0 using the available verified local executable                                                                                 |
| `node scripts/runtime/toolchain.cjs`                                              | Exit 0; exact runtime/declarations                                                                                                   |
| `node .github/scripts/g3-record.mjs --check`                                      | Exit 0; blocked record consistency only                                                                                              |
| `node .github/scripts/g3-record.mjs --ready R37`                                  | **Exit 1**, `FAIL R37 is not authorized to start`; correctly blocks actual execution                                                 |
| `git diff --check`                                                                | Exit 0                                                                                                                               |

The complete final-head secret scan is run after the normal-hook commit and its
exact SHA/file/byte/result is reported in the PR handoff. Final GitHub CI/CodeQL,
base integration and post-merge control results remain the coordinator's gates.
No final remote result is inferred from a local pass.

## What the 74 tests prove

| Test file                   | Cases | Scope                                                                                                                                                                                                                             |
| --------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorize-target.test.cjs` |    24 | Independent key pins/signatures, exact identity/release/authority scope, immutable/distinct image identities, time and budget negatives, forbidden addresses, protected input files and the real unchanged G3/source denial       |
| `execution.test.cjs`        |    10 | Session binding, request/byte/concurrency/rate/time/error stops, cancellation, atomic retained replay receipts, all production CLIs denying before missing secrets/network                                                        |
| `run-security.test.cjs`     |     6 | Complete fixed protocol and failures for stale builds, foreign subjects, privilege leakage, private cache/ownership, CORS and CSRF                                                                                                |
| `run-load.test.cjs`         |     3 | Signed phase counts, measured latency/sample/rate/connection limits, route mix, error stop/drain and p95 stop                                                                                                                     |
| `run-failures.test.cjs`     |     3 | Dependency degradation/recovery observation, healthy-only false-proof rejection and independent liveness failure                                                                                                                  |
| `transport.test.cjs`        |     8 | DNS pins/rebinding, approved route/method/header constraints, real disposable TLS/name/chain/address checks, redirects, bounded/compressed bodies, absolute timeout and a complete 28-probe security protocol over loopback HTTPS |
| `verify-evidence.test.cjs`  |    20 | Signatures, source/operator/deployment binding, scope/chain/statistics/budget/probe tampering and false hosted/acceptance claims                                                                                                  |

The HTTPS server is a newly generated local certificate and protocol fixture,
not the deployed API. Other protocol tests use explicit transport doubles.
Reports always carry `LOCAL_CONTROL_TEST`, no gate assertion and no hosted TLS
provenance. Raw cookies/document bytes do not appear in generated evidence.

## Defects caught before the checkpoint

The authority negatives first detected an absent operator accepted through
regular-expression coercion. Explicit string validation corrected it. The
joined protocol tests then rejected early timer wakes that could start a request
before the approved rate slot. The scheduler now rechecks the monotonic deadline
and records the same actual start instant used to reserve the next slot. No
rate, timeout, assertion or security rule was weakened. Routine unused-variable
lint failures were corrected in the tests without exclusions.

## Explicitly unexecuted or incomplete

No real target DNS/HTTPS/load/fault call, Railway/Vercel deployment mutation,
provider call, outbound message, financial sandbox acceptance, real database
acceptance, browser journey or on-call alert was executed by this task. No
approval or credential was invented. Existing application/source behavior was
not certified by the local fixtures.

Actual deployment validation remains incomplete: the canonical contract names
distinct OCI API/migrator/web images, while the hosted web application is a
Vercel static deployment. There is no live Railway/Vercel delivered-artifact
adapter; signed image declarations and matching source/config/build-info do not
prove that Vercel served the accepted build. The canonical image contract is
preserved rather than relaxed.

Actual fault control, resource/pool/worker/queue telemetry, supported browser
coverage, current security inventory/artifact scans, real on-call delivery and
all other gaps in [RISKS.md](RISKS.md) remain blockers. Healthy before/after
observations can never establish failure acceptance, and even a fully observed
dependency transition retains `FAULT_CONTROL_NOT_IMPLEMENTED` and an INCOMPLETE
outcome. G3 stays BLOCKED and every report keeps `hostedAcceptance: false`.
