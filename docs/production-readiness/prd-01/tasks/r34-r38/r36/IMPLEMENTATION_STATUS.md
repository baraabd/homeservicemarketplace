# R36 task record — application rollback preparation

Recorded date: **2026-12-11**. Source base:
`83989c484dae4c53b0fce96735bb29738559b3d9`.

## Implemented in this task

- Recovery-set validation joins source/target identities, every named/checksummed
  migration, schema history/catalog fingerprints, prior immutable images,
  private runtime configuration and hashed recovery artifacts.
- An executable isolated application rehearsal validates independent signed
  short-lived operator authority, consumes a nonce and holds an exclusive target
  lock. It refuses original resource overlap, external peers, bind/remote volumes,
  changed artifact bytes, mutable images and administrative application DB roles.
  Actual CLI apply also requires the unchanged canonical G3/R36 readiness gate;
  signed JSON does not grant operational Wave 4 execution while that gate is blocked.
- The fixed actual PostgreSQL observation and rollback-only guard transaction
  cover the legacy and decision-backed reconciliation behavior introduced by G3.
  No old migrator, database reset, data mount or automatic fallback is invoked.
- New API/Web containers start with money/mail/media workers disabled and only
  approved restored endpoints. Real GET probes require three independent active
  role accounts, private owner/denied access, actual legacy/provenance cases,
  correct served source/configuration/CSP and unchanged forward schema.
- The independent CI workflow contains Linux/Windows boundary checks and real
  PostgreSQL 16/18 tests on disposable databases. Its output explicitly excludes
  immutable-image rehearsal, hosted acceptance and release acceptance.
- An operator guide, JSON Schema and deliberately invalid replacement example
  document the supported topology and exact inputs.

## Verification actually performed locally

| Check                                                     | Observed result                                                  |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| Two Node standard-library boundary/orchestration suites   | **61 passed; 0 failed, skipped, cancelled or TODO**              |
| ESLint on all five new CommonJS implementation/test files | Exit 0; no warnings/errors                                       |
| G3 record consistency check                               | Exit 0; G3, Wave 4 and final join remain `BLOCKED`               |
| Canonical `--ready R36` check                             | Exit 1; runtime start remains unauthorized in the canonical gate |

The unit suites execute the real orchestration code with Docker/network fixtures.
Their complete scenario pass is **not** evidence that real Docker containers or
an older image have run here. `docker` and `psql` are unavailable on this executor.
The separate real PostgreSQL CI suite has been authored, but its final-head CI
result must be recorded from GitHub after publication.

Independent review reproduced three additional failures before correction: the
seeker role probe expected a non-existent `seeker` wire role instead of `customer`;
a remote named pipe could pass the local-daemon prefix check; and subsequent
Docker operations reused a mutable context. The fixes bind all operations to the
verified local endpoint and test the actual customer role. All 60 tests pass
after correction. The workflow is registered in the shared CI inventory.

The first published workflow was rejected before scheduling jobs because the
service container ID used the `job` context in job-level environment settings.
That runtime-only context is now resolved in each PostgreSQL test step. The
failed run is retained as history; only new final-head results can establish
the required source-level CI acceptance.

## SQL environment isolation follow-up

Active mode: **Integration and Bug-Fix Mode**. Source base for this follow-up:
`223e5512ebe787905e6392591f8aa04be7677d5f`.

Review of [CodeQL alert 50](https://github.com/baraabd/homeservicemarketplace/security/code-scanning/50)
identified a path from the old psql no-prompt option through the returned Prisma
migration/catalog JSON to its SHA256 content fingerprint. That fingerprint checks
recovery metadata integrity; no authentication password is hashed on this path.
The SHA256 implementation, catalog query, migration identities and approval gates
remain unchanged. No alert dismissal, suppression or scanner exclusion was added.
A new final-source CodeQL run must determine the alert's actual current state.

The review also found a concrete connection-isolation defect: overriding only
`PGHOST` and `PGPORT` still allowed inherited `PGHOSTADDR`, `PGSERVICE`,
`PGSERVICEFILE`, `PGOPTIONS` and other libpq/startup settings to influence the
command. PostgreSQL documents those independent defaults in its
[libpq environment reference](https://www.postgresql.org/docs/16/libpq-envars.html).

Every schema observation and rollback-only guard transaction now starts through
an absolute `/usr/bin/env -i` inside the exact approved PostgreSQL container. Its
entire environment is the fixed binary search path, local Unix socket, port 5432,
a five-second connection timeout and UTF-8 client encoding. Explicit database and
user arguments, `ON_ERROR_STOP=1`, SQL timeouts, read-only catalog observation and
rollback-only fixture transactions are retained. `psql -X -w` keeps startup files
and interactive prompts disabled; PostgreSQL documents `-w` as the same option
as `--no-password` and `-X` as the same option as `--no-psqlrc` in its
[psql reference](https://www.postgresql.org/docs/16/app-psql.html).

The boundary regression failed before correction and now passes with the full
**61-case** local suite. It inspects every actual Docker command emitted by the
orchestrator. On POSIX it also executes that exact environment-clearing prefix
with a harmless process probe under hostile inherited libpq, startup and PATH
settings; only the five approved variables survive. The Windows unit lane checks
the Docker arguments; it does not claim to execute a Linux container locally.
The two existing real PostgreSQL cases now reuse the production SQL helper under
hostile inherited routing/service/session settings. Their PostgreSQL 16/18 CI
runs remain required on the final source; no real database ran on this executor.

## Acceptance that remains open

**Actual immutable-image rehearsal: NOT_REHEARSED. Overall R36: NOT_ACCEPTED.**

The owner still needs an independently allocated restore target, an actual
verified recovery set, protected key recovery, approved recovery objectives,
trusted operator authority, previous accepted immutable images, exact runtime
configuration and isolated test sessions. Full object-version/delete-marker
restoration, safe replay, actual restored browser journeys, achieved RPO/RTO and
cutover approval remain separate REC-01–REC-14 obligations.

This task makes no G3 approval, release approval, policy decision, backup success,
Railway restart or production deployment claim. No source database, owner data or
hosted resource was changed while implementing and testing these controls.

See [the operator guide](../../../../r36/MIGRATION_FREE_REHEARSAL.md)
and [machine-readable local validation](local-validation.json).
