# First local PostgreSQL preservation and isolated restore

Status: **implemented; owner-data backup and independent recovery NOT_RUN**.
Mode A. Base source: `83989c484dae4c53b0fce96735bb29738559b3d9`.

The owner confirmed that there are no backups and that the working database is
local PostgreSQL/Docker. This task promotes the separately reviewed first-copy
helper into the application's operational scripts and adds real Docker/PostgreSQL
acceptance on synthetic CI data. It does not treat an existing volume, a metadata
inventory, a test fixture or a dump listing as a backup of the owner's data.

## Operation and boundaries

`scripts/production/recovery/first-postgres-backup.cjs` requires an explicitly
named, already running container and database. It resolves the effective Docker
context and pins a local Unix socket or local Windows named pipe for all calls;
remote TCP/SSH/UNC endpoints are refused. Native PostgreSQL tools run inside the
source container against its local socket, with inherited host/service overrides
cleared. The server and pg_dump major versions must match.

The helper streams a custom-format dump directly into a newly created host file
outside Git, without a text-encoding pipeline. It fsyncs and hashes the archive,
checks its header and native table of contents, and writes a local manifest.
Existing output is never overwritten. Failed or warning-producing operations
retain partial data and report INCOMPLETE instead of success; raw PostgreSQL
stderr is suppressed because it can contain private rows.

With `--verify-restore`, the helper creates a distinct PostgreSQL container from
the exact already present source image ID (`--pull never`), without source mounts,
network access or published ports. It waits for the final initialized server,
restores transactionally, and checks the restored database. Source and target
mount isolation is inspected before restoration. The target and output are
retained for review. The helper does not start/stop/recreate the source, run
application migrations, reset data, or clean up user containers/volumes.

The destination is a **plaintext database copy**. The owner must select protected,
encrypted storage and an independent retained recovery destination before this
can support production approval. Ownership/ACLs are intentionally omitted from
the first restore check; database roles, secrets, public/restricted media, Redis,
mail and object versions need their own preservation and recovery procedure.

## Local invocation

First inspect the actual container name. The example uses `hsm-postgres` only
after it has been confirmed locally:

```powershell
docker ps -a --format "table {{.Names}}\t{{.Image}}\t{{.Status}}"
$HsmBackupRoot = Join-Path $env:USERPROFILE 'HSM-Backups'
node scripts/production/recovery/first-postgres-backup.cjs --container hsm-postgres --database homeservicemarketplace --user postgres --out "$HsmBackupRoot" --verify-restore
```

If the source is not already running, the helper refuses and does not start it.
Review its actual configuration and preserve any container-only media before
recreating application containers. The default local API's restricted-upload
directory may live in its writable layer; a PostgreSQL dump cannot preserve it.
The previously provided local-preservation guide remains historical guidance;
this script path is the canonical executable after this PR is merged.

Do not upload the dump or archive listing to GitHub or chat. A sanitized result
can report status, byte count, SHA-256 and restore status. Do not equate
`DATABASE_COPY_RESTORE_CHECK_PASSED` with complete application or R36 recovery.

## Verification

The copied helper initially passed all **12** existing tests. The repository's
ESLint rule required preservation of the caught error as an internal `cause`;
that was corrected without logging/persisting the cause. The same 12 tests then
passed again, with zero skipped/failed cases. Scoped ESLint, formatting and syntax
checks passed. The pinned source toolchain is Node 24.21.0 / pnpm 10.32.1.

`local-postgres-preservation.yml` adds:

- Ubuntu and Windows tests of binary streaming, interrupted writes, context
  precedence, output exclusion, no overwrite and isolation/failure boundaries.
- Actual Linux Docker dump/restore tests on PostgreSQL 16 and 18 candidates.
  The fixture is a newly allocated, explicitly labelled CI database. It includes
  Arabic text, binary values, integers beyond JavaScript precision, sequences
  and a view. Exact SQL-derived fingerprints must match before and after the
  restore, the source must remain unchanged, and the target must have independent
  mounts with no network or published ports.
- Source-bound verification metadata only. Archives and row data are not
  uploaded. CI evidence expressly records `ownerDataBackedUp: false`,
  `hostedRecoveryAccepted: false`, and `productionAccepted: false`.

The two pinned multi-platform PostgreSQL image digests were independently read
from Docker Hub's official `library/postgres` tag API on 2026-12-11. Exact references
are in the workflow; no local/hosted database version is changed by that choice.

The dedicated workflow is included in the repository CI environment inventory.
Its task-specific jobs must pass before this PR can be accepted, even though
they are not additions to the currently configured thirteen branch-rule checks.
The inventory verifier and all seven existing inventory tests pass locally.

Actual Docker/PostgreSQL tests were **NOT_RUN in the editing environment**, which
has no Docker daemon. The PR remains pending until its new matrix and required
repository checks run successfully on the final SHA. Final CI run/artifact IDs
are recorded in the PR and unified task register, not fabricated here.

## Production closure still required

The owner must execute preservation of the actual local data and all media,
choose the encrypted off-device destination and an independent restore target,
then provide evidence of restoration and application acceptance on that target.
RPO/RTO, retention, recovery credentials and deletion/revocation reconciliation
also remain operational decisions. No original data has been read or changed
by this source delivery, and no Railway service has been restarted.

Rollback is a reviewed source revert. It must not delete existing archives or
the separately retained restore containers. The helper itself has no deletion
or rollback-over-source option.
