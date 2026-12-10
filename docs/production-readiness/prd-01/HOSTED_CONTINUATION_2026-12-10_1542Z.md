# Hosted continuation — 10 December 2026, 15:42 UTC

## Reconstruction and fresh check

This record was reconstructed after the executor restart removed the local evidence files. It uses the retained conversation/tool records plus new read-only Railway calls. It is **not a byte-identical restoration** of the lost file.

The fresh current-state check was captured at **17:22:56 UTC / 18:22:56 Europe/Stockholm**. Bounded deployment histories, shutdown logs, volume metadata, the production pending patch and backup listings were retrieved again. Source bindings were additionally checked at 17:24 UTC.

**Both designated Railway environments remain offline.** Staging has ten offline service records, zero active deployments and no pending or staged work. Production has ten offline service records and zero active deployments, with its original November 30 staged patch unchanged.

This reconstruction and continuation made no runtime, stop, redeployment, backup, resource, source/configuration, variable/secret or plan-upgrade changes.

## Three staging recovery deployments: final observed state

| Service    | Deployment                             | Engine shutdown evidence, UTC                                                              | History `REMOVED` record updated, UTC |
| ---------- | -------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------- |
| MinIO      | `7b92f6bb-5f9a-44b3-8b32-53873fa6b58a` | 15:15:29.912 — exiting on TERMINATED signal                                                | 15:15:31.494                          |
| Redis      | `52271166-8356-4c78-9e97-4a9db3ce1e73` | 15:15:30.426 — shutdown; AOF fsync and final RDB saved at 15:15:30.602                     | 15:15:31.875                          |
| PostgreSQL | `12f196e6-c8eb-434e-a454-8fae1a61cf98` | 15:15:30.147 — smart shutdown; checkpoint completed and database shut down at 15:15:30.187 | 15:16:31.058                          |

The sixteen bounded runtime-log entries were retrieved again with the same content. They support a coordinated signal-driven stop around **15:15:30 UTC / 16:15:30 Stockholm**. They do not identify its actor, business reason, billing reason or authorization.

Deployment `creator` is a creation field, not a removal actor. `meta.reason=redeploy` is the launch reason, not the stop reason. Redis's generic “User requested shutdown” message does not identify a person. Ordinary PostgreSQL shutdown LOG lines were ingested with stream severity `error`; that label alone is not evidence of a crash.

The exact unaccepted MinIO deployment is **REMOVED with no active instance**. Its stop objective is observed satisfied, without claiming this continuation canceled it. The earlier floating rebuild and volume mount still occurred.

PostgreSQL's completed checkpoint and Redis's final save support orderly engine shutdown. They are not backup-restoration or whole-dataset integrity proof.

## Retained resources and production patch

All four staging volume IDs, service mounts, capacities and live-resource states match the prior captured records:

| Purpose           | Volume ID                              | Mount                      | Capacity |
| ----------------- | -------------------------------------- | -------------------------- | -------- |
| PostgreSQL        | `6a981a44-f9e8-4179-8ac0-24f05a2c71b4` | `/var/lib/postgresql/data` | 5,000 MB |
| Redis             | `d8328020-7923-42fb-8d1e-297d3c182536` | `/data`                    | 5,000 MB |
| MinIO             | `63475326-bad5-4f9f-b413-bf5d38fb8555` | `/data`                    | 1,024 MB |
| ClamAV signatures | `e71acff6-bc8a-441d-8a85-107aff5958da` | `/var/lib/clamav`          | 2,048 MB |

The same identity/mount/capacity/state comparison passed for all four production volumes.

Production patch `d58872c9-51ad-42d3-973d-da7402b1296a` remains STAGED, with three changes and unchanged timestamps. Its redacted changes match the earlier record: same-to-same API source commit `3a73ff52b7d19a67c6c30279ea31038c186abb27`, plus `SOURCE_SHA` and `HSM_SOURCE_SHA` additions. It remains non-destructive and unapplied.

This comparison covers the inspected status, volume and patch dimensions; it does not invent an audit history of unrelated actions.

## Source bindings before the develop merge

Read-only service inspection found explicit commit pins on both staging services attached to the HSM repository:

| Service  | Repository / branch                          | Explicit source pin                        | Pending changes |
| -------- | -------------------------------------------- | ------------------------------------------ | --------------- |
| API      | `baraabd/homeservicemarketplace` / `develop` | `b95e6b9dff689bab5257183fccd3376a2de04245` | None            |
| Migrator | `baraabd/homeservicemarketplace` / `develop` | `83c6ba5b195207751fb7033163858f06724a7014` | None            |

The API uses repository root context and `apps/api/Dockerfile`. No operational command values or secret values are included.

Railway's documented source-binding behavior says an explicit `commitSha` follows that commit instead of the branch. This supports that these two bindings will not automatically adopt a new `develop` merge. Independent automations were not inspected, so this is not a blanket claim about every possible trigger. The MinIO service's source repository is `railwayapp-templates/minio`, not the HSM repository.

## Preserved startup and MinIO-deviation evidence

Earlier successful startup observations remain historical:

- PostgreSQL **18.7** detected retained data, skipped initialization and accepted connections.
- Redis **8.2.13** loaded retained RDB/AOF data and accepted TLS connections. Its separate Railway statistics reader returned **“Socket closed unexpectedly.”** No cause was established.
- PostgreSQL table statistics reported `public._prisma_migrations.liveRows=86`. This was a statistics estimate, not exact migration names, `COUNT(*)`, checksums or pending/failed-state validation.

The earlier MinIO redeploy requested deployment `3290b2ec-0777-4380-9b73-60a1988a123f`, but build logs showed a fresh build of template commit `4a260461496f2ecd60944a51e6df6dabc073720f` using `golang:latest` and `go install github.com/minio/minio@latest`. It resolved `v0.0.0-20260212201848-7aac2a2c5b7c`; runtime identified itself as `DEVELOPMENT.GOGET (go1.27.5 linux/amd64)`.

That deployment mounted the retained volume at **14:03:01 UTC** and reached SUCCESS at **14:03:05 UTC**. The intended immutable restoration was not accepted. The later REMOVED state does not erase the earlier rebuild or mount.

## Immutable MinIO: mechanism available, approved artifact missing

No approved deployable immutable MinIO image digest was established.

Earlier repository inspection found a checksum-verification pattern in `scripts/ci/install-minio-fixture.sh`: fixed Go version, checksum-backed module resolution and an embedded-module identity check. However, `apps/api/test/integration/r20-storage/fixture/Dockerfile.minio` explicitly declares **TEST SERVICE ONLY**. Its source pin is `RELEASE.2025-10-15T17-29-55Z` with Go 1.24.8, and R20's historical image hash is abbreviated. These are not an approved hosted replacement or a complete deployable digest.

A future reviewed source change can stage an approved image or fixed-source build on only the existing staging service by supplying `staged:true` and its explicit environment ID. A live source attachment applies to every environment and is unsuitable for an isolated staging change. Pinning a repository commit is also insufficient if its Dockerfile consumes `latest`.

Before another storage attempt, obtain an approved full immutable digest or independently verified fixed-source build with trusted provenance, plus recovery/compatibility evidence for the retained volume. Do not blindly substitute the older test fixture onto a volume mounted by the 2026 build. No replacement reference was invented or staged.

## Backup status

Fresh PostgreSQL and MinIO listings still contain **no backups and no schedules**.

The earlier authorized PostgreSQL manual-backup request, labeled **PRD-01 pre-migration 2026-12-10**, was refused because the workspace is not on Pro. Railway explicitly reported that nothing was backed up or changed. The request was not repeated, and no plan upgrade was attempted.

No configured or verified external backup mechanism was established. Earlier repository inspection of `infra/production/platform/README.md` found base-backup/WAL recovery and isolated restoration described as proposals, not achieved configuration. A logical dump alone does not establish that proposed PITR objective.

The missing input is a verified existing external backup/recovery arrangement or a separate owner decision about native-backup entitlement. New migrations and further application deployment require a recoverable baseline. This continuation performed no export, alternate backup or restore test.

## Evidence and privacy

The reconstructed machine-readable record is `hosted-continuation-2026-12-10-1542z.json`. Its reconstruction metadata identifies the original inspection time and fresh read times. Historical recovery facts are labeled separately from fresh platform responses.

An earlier optional read of existing Railway support threads failed with MCP `-32603 Internal error`, adding no actor or shutdown-reason evidence. No support message was sent.

Creator identity, log attributes, operational commands and secret values are omitted. No application row data was requested.
