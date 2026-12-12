# R36 — Isolated application rollback rehearsal

Status: **SOURCE PREPARATION IMPLEMENTED. Actual immutable-image rehearsal
NOT_REHEARSED. R36, G3, hosted acceptance and release acceptance remain unaccepted.**

This increment implements recovery-set validation and an executable application
rollback rehearsal. It does not create a backup, restore owner data, approve a
financial policy, start Railway, deploy a production release or change the G3
record. The earlier R36 preflight documents remain historical evidence of the
source they inspected.

## The concrete gap

`infra/production/staging.cjs --apply` unconditionally runs `api-migrate` before
replacing API/Web. It must not be used with an older release manifest as an
application-only rollback. The new runner is a separate **isolated rehearsal**:
it starts previously accepted API/Web digests against an already restored,
forward-schema database. The old migrator digest is retained only as lineage;
it is never inspected, pulled or executed.

The runner is intentionally not a production cutover command. It does not stop
an existing application, attach an original volume or reset a database. Its only
Docker mutations create two new isolated application containers, execute fixed
rollback-only fixture SQL in the approved restored PostgreSQL container, and stop
those two new containers after a successful rehearsal. Containers and data stay
available for inspection. A failed phase retains its lock and created resources;
there is no relaunch, fallback, automatic cleanup of data or retry of SQL/probes.
Only bounded read-only readiness observations repeat while the API starts.

## Files and commands

- `scripts/production/recovery/validate-recovery-set.cjs` validates exact source,
  target, migration, image, artifact and useful-service requirements. It streams
  artifact hashing, checks the recorded byte counts, rejects symlinks and path
  escapes, and joins the prior accepted-release and restore records.
- `scripts/production/recovery/rehearse-rollback.cjs` performs the actual isolated
  Docker/schema/probe sequence after independent signed operator authorization.
- `scripts/production/recovery/rehearse-rollback.postgres.test.cjs` executes the
  fixed provenance SQL in an explicitly labelled disposable CI database. It is
  not a hosted recovery test.
- `recovery-set.schema.json` describes the input shape. The executable validator
  also enforces cross-field conditions, time bounds, exact mandatory scenarios
  and resource separation that JSON Schema alone cannot express.
- `recovery-set.example.json` contains deliberately invalid replacement markers.
  It cannot authorize or start a rehearsal.

Preparation is read-only and does not invoke Docker:

```sh
node scripts/production/recovery/validate-recovery-set.cjs \
  --check /secure/r36/recovery-set.json /secure/r36/artifacts
node scripts/production/recovery/rehearse-rollback.cjs \
  --check /secure/r36/recovery-set.json /secure/r36/artifacts
```

A successful preparation result is `NOT_REHEARSED`. It proves neither the
authenticity of an unsigned operator report nor the ability to restore data.

An actual rehearsal needs every explicit input below:

The actual `--apply` CLI first requires the existing canonical
`.github/scripts/g3-record.mjs --ready R36` gate to pass. It currently refuses
execution because G3/Wave 4 remain blocked. Signed target evidence cannot bypass
that gate. There is no bypass flag or environment override. Offline `--check`
and the disposable PostgreSQL guard CI do not invoke the operational start gate.

```sh
node scripts/production/recovery/rehearse-rollback.cjs \
  --apply /secure/r36/recovery-set.json \
  --artifacts /secure/r36/artifacts \
  --authorization /secure/r36/operator-approval.json \
  --trusted-key /secure/authority/recovery-approver.pub.pem \
  --trusted-key-sha256 INDEPENDENTLY_APPROVED_PUBLIC_KEY_FILE_SHA256 \
  --runtime /secure/r36/api.env \
  --sessions /secure/r36/test-sessions.json \
  --lock-directory /secure/r36/locks \
  RECOVERY_SET_ID@CANONICAL_RECOVERY_SET_SHA256
```

Use the pinned repository toolchain: Node 24.21.0 and pnpm 10.32.1. The application
images must already exist locally by digest. The runner uses `--pull never` and
never obtains registry credentials or provisions resources.

## Required existing isolated target

Version 1 supports a local Docker daemon and an IPv4-only, `internal` local bridge
with exactly four approved running infrastructure peers: PostgreSQL, Redis,
MinIO-compatible storage and an SMTP sink. API and Web are added during the
rehearsal. All infrastructure peers must have only that network, no published
ports, no extra hosts/devices/capabilities and no privileged/host networking.
Volumes must be explicitly named local volumes without remote/local-bind driver
options; bind mounts and source volumes are refused. API/Web have read-only root
filesystems, no data mounts, dropped capabilities, no-new-privileges, resource
bounds, no restart policy and loopback-only ports.

The target database cluster/system identifier, database name, application user,
network ID, container IDs and volume names must differ from the source identities.
Version 1 supports logical restores into a different PostgreSQL cluster and the
application's `public` schema; physical clones retaining the original PostgreSQL
system identifier and other schemas are refused. The local PostgreSQL container
must provide the `postgres` OS/database observer and its local Unix socket.

The target must already have been independently restored and checked. Its signed
restore evidence must resolve unknown external outcomes and post-snapshot
revocations/deletions, join the snapshot/object/key artifacts, and attest real
egress denial. This tool verifies that attestation's bytes and signature; it does
not replace an independent network denial test or full object-version restoration.
The Docker checks also inspect actual network peers, mounts and application
configuration before and after the probes. A cooperative lock cannot prevent a
different privileged host administrator from changing Docker/network state;
operator access controls remain required.

## Approval, artifacts and key authority

The exact canonical set digest includes the source/tree, prior accepted image
digests, full forward migration names/checksums, schema fingerprints, runtime
configuration digest, target identities, all artifact digests and required probes.
Canonical JSON uses sorted object keys, preserved array order and JSON scalar
encoding; the exported `canonical`/`digest` functions are the implementation.

An independent recovery approver signs the canonical authorization payload using
Ed25519. The runner receives only the public key. Its file SHA-256 must come from
an independently trusted operator/key-management channel, not from the recovery
manifest or the same unreviewed archive. A new arbitrary self-signed key is not
evidence of an accepted release or an approved restore.

The envelope contains exactly `payload` and a base64 `signature`. Its payload is:

```json
{
  "schemaVersion": 1,
  "scope": "ISOLATED_APPLICATION_ROLLBACK_REHEARSAL",
  "recoverySetSha256": "CANONICAL_SET_SHA256",
  "targetSha256": "CANONICAL_TARGET_SHA256",
  "issuedAt": "UTC_ISO_INSTANT",
  "expiresAt": "UTC_ISO_INSTANT",
  "operator": "NAMED_OPERATOR_REFERENCE",
  "nonce": "32_LOWERCASE_HEX_CHARACTERS"
}
```

An authorization lasts at most one hour, cannot outlive the recovery set, and is
checked again before mutating phases. A recovery set lasts at most 24 hours.
The private operator-owned lock directory must be shared by all invocations for
the same host/target. A consumed nonce marker is retained even on success; a
previous attempt cannot be repeated by reusing the same signed approval.

Artifact paths are relative to one explicit artifact directory; they cannot be
URLs, absolute paths, symlinks or commands. Every artifact has `path`, `sizeBytes`
and `sha256`. Hashing is streamed with a 64 GiB file ceiling; structured reports
are bounded to 1 MiB. The set requires:

| Artifact          | Required authority or content                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `snapshot`        | The selected original backup bytes; this tool does not write or restore them.                                                                                            |
| `objects`         | Full object/version/deletion/retention inventory selected by the recovery operator.                                                                                      |
| `keys`            | `schemaVersion: 1`, nonempty object/mail key-version reference arrays and the separately retained decryptability-evidence digest. Never raw keys.                        |
| `acceptedRelease` | `schemaVersion: 1`, `decision: ACCEPTED`, exact rollback source/tree and all three image digests. The signature authenticates the approver's assertion over these bytes. |
| `restore`         | The exact record below, joined to source/target/schema and the other artifact hashes.                                                                                    |

The restore record has `schemaVersion: 1`, `recoverySetId`, `sourceSha256`,
`targetSha256`, `forwardSchemaSha256`, `snapshotSha256`, `objectsSha256`,
`keysSha256`, `status: RESTORED_ISOLATED`, `unresolvedExternalOutcomes: 0`,
`revocationsAndDeletionsReconciled: true`, `egressDenied: true`, and `verifiedAt`
no later than set creation. These are external evidence claims requiring the
trusted approver; copying these values into a file does not create a restore.

## Runtime and useful-service proof

The API environment is a bounded private file outside the repository. Its byte
digest is approved with the set. The runner reads it once, validates the permitted
settings and writes a private temporary normalized snapshot for Docker; concurrent
changes to the input cannot alter the already-validated values. The temporary
credential snapshot is removed afterwards. Docker still retains its environment
configuration, so the daemon and retained containers are privileged operator data.

Only target-local PostgreSQL, Redis, SMTP and MinIO endpoints are allowed. Public,
restricted and portfolio buckets must be distinct and use the recovery project
namespace. Startup overrides, migration credentials, cookie-domain overrides,
external proxies and arbitrary environment variables are refused. The normal
image bootstrap still applies application runtime safety validation. This isolated
runner calls `node dist/main.js`, because the production deployment preflight
requires active delivery workers and is unsuitable for a no-egress recovery drill;
it does not weaken or modify that preflight.

Outbox/payment/refund dispatch, durable mail, scanning, verification-expiry and
media-cleanup workers are explicitly off before API boot. AI/WhatsApp credentials
and Stripe configuration are empty; MongoDB and telemetry export are disabled.
Direct mail is restricted to the isolated sink. Restored protected key references
and the supported `MAIL_INTENT_ENCRYPTION_KEY`/private-evidence configuration must
still be resolved by the operator. The runner never retrieves secret values.

The `sessions` file contains exactly `seeker`, `provider` and `admin` test-session
access tokens obtained through normal authentication on the isolated dataset.
They must resolve to three distinct active accounts; the runner never mints a token or changes roles. It sends
only explicit cookies to loopback with `credentials: omit`, never follows
redirects, and never opens a browser or shares its cookie jar. API/Web cookie
prefixes must match the served build configuration. The original image's public
origin is checked as build metadata; it is not contacted.

Before startup, the runner observes the real PostgreSQL system/database identity,
the complete Prisma migration history, ordered active names/checksums and a catalog
fingerprint covering relations, columns, constraints, indexes, enums, functions,
triggers, policies, views and sequences. It rejects unfinished migrations,
disabled required guards and an application database role with administrative or
database/schema creation privileges. The baseline must come from independently
reviewed actual observations of this restored target, not from the example file.

The fixed provenance transaction creates disposable fixture users/exceptions,
proves that a resolved legacy exception cannot reopen without provenance, that a
case cannot resolve without a matching decision, that a matching maker/checker
decision allows resolution, and that decision history cannot be changed. It always
rolls back. This is a real database behavior probe; it does not call a payment rail.

After startup, mandatory GET probes verify three authenticated role sessions,
one private document for its owner and denial for the wrong role/anonymous user,
plus distinct legacy and provenance-backed reconciliation cases. Their database
rows must actually cover a legacy exception without a case and a case with its
matching immutable resolve/reopen decision. Positive response digests must match
approved values: session JSON uses canonical JSON after checking the active role;
private content uses raw bytes; financial JSON uses canonical JSON after checking
authoritative/no-store provenance and a fresh `readAt`, then omitting exactly that
volatile `provenance.readAt` field. No operator-defined ignored fields are allowed.
The private allow/deny paths must address the same object. The served API SHA,
Web build-info/public configuration and actual
document CSP are checked. Schema/history fingerprints must remain unchanged after
useful-service probes. Health checks alone cannot produce a pass.

## Results and remaining R36 work

| Result                                  | Meaning                                                                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_REHEARSED`                         | Configuration/artifact checks only; no Docker action occurred.                                                                           |
| `REHEARSAL_FAILED`                      | A phase failed; lock/resources retained for operator inspection, no fallback.                                                            |
| `REHEARSAL_PASSED_NOT_RELEASE_ACCEPTED` | This exact authorized isolated application rehearsal passed its fixed probes. It is not a hosted/browser/production acceptance decision. |

The increment does not implement full backup/restore orchestration, enumerate and
restore every object version/delete marker, prove all key-recovery and safe replay
paths, measure achieved RPO/RTO, run a browser cross-role journey or authorize
production cutover. Those REC-01–REC-14 obligations remain in `ACCEPTANCE.md`.
No actual owner-data backup, restore, prior-image rehearsal or hosted acceptance
was executed while writing this increment.

The new CI workflow executes portable boundary/orchestration tests and real
PostgreSQL 16/18 provenance tests on newly allocated disposable service containers.
CI database images are pinned by version and digest. They are test dependencies,
not approval of the deployment's actual release/storage images.
The workflow emits `SOURCE_POSTGRES_GUARD_PROOF`, explicitly retaining
`immutableImageRehearsal: NOT_REHEARSED`, `hostedAcceptance: false` and
`releaseAcceptance: false`. Final CI results must be checked on the actual PR head.
