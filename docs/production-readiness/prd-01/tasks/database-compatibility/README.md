# Task 10 — database compatibility and migration lineage

## Decision

**Production acceptance remains blocked.** This change supplies executable
source checks and isolated compatibility CI. It does not access the owner's
local PostgreSQL/Docker installation, recover a backup, inspect existing row
data, start Railway, deploy a release or approve a production migration.

The source audit used `83989c484dae4c53b0fce96735bb29738559b3d9`, which contains
88 SQL migrations. The task branch now integrates the forward integrity migration
from [PR #267](https://github.com/baraabd/homeservicemarketplace/pull/267),
`20261211090000_preserve_financial_identities`, with exact SHA-256
`aae5bfedae11e2fda3b56e6f771f00eef6ea335c2e1d611289e9855ce4572177`.
That brings the source inventory to 89 migrations. PR #267 must be accepted before
this task can merge. CI generates a fresh complete inventory from its checked-out
commit; neither the count nor this document is the acceptance authority.

| Proof                                                    | Status at implementation                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------ |
| Exact source migration inventory and SHA-256 checksums   | Implemented; source manifest generated locally                           |
| Offline source/history comparison and refusal cases      | 36 focused tests passed on Node 24.21.0                                  |
| PostgreSQL 16 / Redis 7 baseline compatibility           | Dedicated real CI matrix added; execution pending                        |
| PostgreSQL 18 / Redis 8.2 hosted-family compatibility    | Dedicated real CI matrix added; execution pending                        |
| Existing owner's database history and data compatibility | **NOT_RUN** — database is on the owner's inaccessible local machine      |
| Backup, independent restore and rollback proof           | **NOT_RUN** — no available backup or approved independent restore target |
| Hosted API/web journeys and production acceptance        | **NOT_RUN** — hosted services are offline                                |

## Changes and their purpose

`infra/production/database/verify-migration-lineage.cjs` compares every source
migration name and exact file-byte checksum with an exported Prisma history row.
It rejects unknown or missing migrations, modified checksums, duplicate completed
attempts, unfinished/invalid states, unsupported or unexpected PostgreSQL major
versions, malformed metadata and unexecuted `migrate resolve --applied` markers.
An explicitly rolled-back known attempt requires a later completed retry with
the same checksum. A foreign rolled-back migration is still rejected.

The CLI accepts a local observation file, never a connection string. Its source
inventory binds the checkout SHA and refuses uncommitted migration files. Source
and exported history hashes identify the compared bytes; they do not authenticate
the export's origin or prove row integrity. The report therefore explicitly says
`existingDataCompatibility: NOT_EVALUATED`, `restoreVerified: false` and
`hostedAcceptance: NOT_RUN`, even when lineage matches.

`migration-lineage.sql` exports metadata in a repeatable-read, read-only
transaction. It does not include credentials, database/user names, application
rows or Prisma error logs. It requires an independently selected connection with
permission to inspect migration history; the runtime API role must retain its
existing denial. Keep the export associated with the operator's separately
recorded source/target identities and collection time.

`rehearse-migration.cjs` now accepts only a reviewed, digest-pinned PostgreSQL
candidate from `compatibility-images.json`. It verifies the real server version
and migrator image source label, compares complete base and head histories,
and fails when recorded privilege, trigger, upgrade or repair assertions fail.
Upgrade preservation compares every preexisting row using its original columns,
allowing intentional added rows/columns. Canonical PostgreSQL JSON text remains
opaque so large integers and decimals never round through JavaScript numbers.
Previously these observations could be false while the final report still said
`COMPLETED`. The rehearsal uses only newly named throwaway containers and random
per-run credentials, and removes only resources it successfully created.

Independent review also reproduced acceptance of a remote Windows named pipe
as a local endpoint. The corrected boundary accepts only local socket/pipe
forms, pins the verified endpoint on every Docker call, and removes inherited
Docker endpoint/context overrides. The migrator must have the expected source
label and an immutable inspected image ID; execution uses that ID with
`--pull=never`. The three additional regression tests bring focused coverage to
34 passing cases. These controls do not establish that an owner backup exists.

## Known integrity dependency

The base source documents immutable ledger accounts but lacks a delete guard on
unreferenced `LedgerAccount` rows, recorded historically as CR-K03-05 in
`docs/production-readiness/ksa-launch/K03/DEPLOYMENT_DESIGN.md`. This matrix now
requires the delete to be refused and the effective delete trigger to exist.
It must fail on an affected source; it does not grandfather the gap. The separate **forward migration in PR #267**, with eleven real PostgreSQL
regressions, is included as an explicit dependency on this task branch. Those
eleven cases passed on its preceding CI head; this task still requires its own
exact-head compatibility matrix. No old migration is edited by task 10, and
including a pending dependency is not its acceptance or a production migration.

## Isolated CI coverage

`.github/workflows/production-database-compatibility.yml` runs for PRs, pushes to
`main`/`develop` and manual invocation. It has read-only repository permission,
no hosted environment binding and no production/provider secrets. Both matrix
entries use immutable official-image manifest digests verified against Docker
Hub's primary tag API on 11 December 2026:

| Candidate     | PostgreSQL         | Redis               | Why included                                        |
| ------------- | ------------------ | ------------------- | --------------------------------------------------- |
| Baseline      | `16.16-alpine3.24` | `7.4.12-alpine3.22` | Existing CI declares PostgreSQL 16 / Redis 7        |
| Hosted family | `18.7-alpine3.24`  | `8.2.13-alpine3.22` | Railway metadata declares PostgreSQL 18 / Redis 8.2 |

Exact digests, tag API URLs and observed tag update times are committed in
`infra/production/database/compatibility-images.json`. These are CI candidate
versions; no offline service is claimed to be running those exact patch levels.
There is no tag fallback if a registry or image is unavailable.

Each matrix entry executes:

1. Actual server-version and running-image readback.
2. The compiled production migration/access-reference initializer on a fresh CI
   database, followed by full source/history lineage comparison.
3. Migration-to-Prisma-schema parity using a new shadow database.
4. The existing constraint-migration fixtures: empty apply, data-preserving
   remediation, and refusal of unsafe email/bid conflicts.
5. The existing migration-bootstrap, production access-reference, real ledger
   and real Redis cross-instance registration-budget integration suites. Empty
   suites, skipped tests and failures fail the job.
6. The actual migrator image's historical-to-head upgrade with synthetic data,
   separate runtime/migrator roles, forbidden privilege probes, immutable ledger
   guards, deliberate migration failure, refused retry and deliberate forward
   repair on a separate disposable PostgreSQL instance.

Artifacts bind the commit, immutable images, actual versions, every migration
name/checksum/completed state, schema diff and test/rehearsal results. Failed
evidence is retained. A successful CI job covers these isolated fixtures only.
The dedicated workflow and integration switches are recorded in the shared CI
environment inventory. Its task-specific matrix must pass before acceptance.

## Local checks and read-only observation

```sh
node --test infra/production/database/*.test.cjs
node infra/production/database/verify-migration-lineage.cjs --source
```

With a separately selected authorized PostgreSQL connection, an operator can
export the existing history without changing it:

```sh
psql -XqtA -v ON_ERROR_STOP=1 \
  -f infra/production/database/migration-lineage.sql > migration-history.json
node infra/production/database/verify-migration-lineage.cjs \
  --observed migration-history.json --expected-major 18
```

Do not pass a credential in an artifact, command argument or chat message. An
export mismatch requires investigation; this verifier never repairs history,
marks migrations applied, resets a database, downgrades a server or runs SQL.

For the destructive synthetic rehearsal, use only its fresh-container workflow
and an image built from the same commit. It has no option for an existing target
database. Its output is never a substitute for preserving the owner's existing
data before a real migration.

## Remaining real-data gate

Before a hosted migration or production acceptance, obtain the owner's real
read-only lineage export, preserve all original data and prove an independent
restore. On that copy, compare relevant pre/post rows and canonical state,
financial history/trigger invariants, roles/grants, object identities and keys,
and old/new application behavior. Record the actual target versions and exact
migration names/checksums. R36 backup/restore and rollback evidence and R37 hosted
acceptance remain separate required proofs.

The requested first phase includes hosted acceptance that depends on preservation,
compatible data and a running isolated environment from the second phase. The
safe execution order is preservation and independent restore, compatibility and
safe storage, aligned isolated deployment, real acceptance, then production
cutover. The [hosted snapshot](hosted-snapshot.json) records the current metadata
boundary without exposing secrets or presenting it as runtime proof.

## Review correction and executed synthetic CI

CodeQL #52 identified a pathname check/read race in the offline lineage reader. Files are now opened once with no-follow/nonblocking flags where supported, checked through that descriptor, read under a strict byte limit, and checked again for identity/size/timestamp changes. Path replacement and concurrent growth regressions fail on the old implementation and pass on the corrected code. All 36 database source-control tests pass; no rule or scanner was suppressed.

The previous published candidate ce9fdc500839e97272b6b55c63e4c7a45b677360 passed [the real compatibility matrix](https://github.com/baraabd/homeservicemarketplace/actions/runs/48761697129) on PostgreSQL 16.16/Redis 7.4.12 and PostgreSQL 18.7/Redis 8.2.13. Each combination passed 46 application cases without skips, 89 exact migration identities and 22 migration-rehearsal checkpoints. Both retained archive hashes were checked against GitHub. The descriptor correction requires fresh CI on its final published head; these synthetic results do not establish compatibility or restoration of owner data.
