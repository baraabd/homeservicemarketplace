# Staging recovery update — 10 December 2026

## Outcome and scope

**Partial recovery; hosted acceptance remains blocked.** At the final readback on 10 December 2026 at 14:06:28 UTC (15:06:28 Europe/Stockholm), three staging dependencies were online and seven services were offline, with no pending work. PostgreSQL and Redis are running on the retained staging volumes. The MinIO attempt also reached platform SUCCESS, but observed build behavior violated the intended immutable-artifact restoration: the stored source was rebuilt against floating upstream inputs. That MinIO result is **not accepted**. Stopping only the new MinIO deployment remains blocked by the lack of an authenticated Railway browser session.

This update supplements, rather than rewrites, the earlier read-only snapshot. Three explicitly scoped staging redeploy calls were made sequentially. There were no production, API/web, bootstrap, migration, configuration/secret, replacement-volume or plan-upgrade actions.

## Exact actions and observed health

Project `df652344-efe8-4915-9156-411711e5d817`; environment `621b44d1-dc9b-4946-8b5f-43096f41b74d`.

| Service    | Existing deployment requested          | New deployment                         | Observed result                                                                                                   |
| ---------- | -------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | `ebfe7319-8cb1-4b54-8ae0-c2a05e39b400` | `12f196e6-c8eb-434e-a454-8fae1a61cf98` | SUCCESS / Online, 1/1; PostgreSQL 18.7, retained database detected, initialization skipped, ready for connections |
| Redis      | `8c52450e-7ce8-47e9-bec0-9954aa80546b` | `52271166-8356-4c78-9e97-4a9db3ce1e73` | SUCCESS / Online, 1/1; Redis 8.2.13, retained RDB/AOF loaded, ready for TLS connections                           |
| MinIO      | `3290b2ec-0777-4380-9b73-60a1988a123f` | `7b92f6bb-5f9a-44b3-8b32-53873fa6b58a` | SUCCESS / Online at 14:03:05 UTC, but floating rebuild detected; immutable restoration not accepted               |

PostgreSQL logs record a prior clean shutdown at 9 December 07:03:47 UTC. The platform's read-only database introspection now succeeds, reports server version number `180007`, and shows no blocked queries at the sampled instant. That is a startup/metadata observation, not application or load certification.

Redis startup reports a host memory-overcommit warning. The separate Railway database-stats reader returns **“Socket closed unexpectedly.”** No cause was established and no setting was changed. Do not equate this reader failure with data corruption or claim it was proved to be a TLS mismatch.

The original volume identities and mounts remain:

| Service    | Volume                                 | Mount                      |
| ---------- | -------------------------------------- | -------------------------- |
| PostgreSQL | `6a981a44-f9e8-4179-8ac0-24f05a2c71b4` | `/var/lib/postgresql/data` |
| Redis      | `d8328020-7923-42fb-8d1e-297d3c182536` | `/data`                    |
| MinIO      | `63475326-bad5-4f9f-b413-bf5d38fb8555` | `/data`                    |

Fresh inventory showed no staged patch. The other seven staging service records remained offline.

## MinIO build deviation and cancellation boundary

The exposed redeploy action describes reusing the specified deployment's existing build. Actual MinIO build logs instead show:

- Stored repository source `4a260461496f2ecd60944a51e6df6dabc073720f`.
- A fresh build from `golang:latest`.
- `go install github.com/minio/minio@latest`, resolving `v0.0.0-20260212201848-7aac2a2c5b7c`.
- Runtime version `DEVELOPMENT.GOGET (go1.27.5 linux/amd64)`.

The deployment mounted the retained volume at **14:03:01 UTC**. It cannot be described as canceled before mounting, or as a proved identical binary.

The coordinator requested cancellation of only this new deployment. The exposed Railway connector has no deployment cancel/stop/remove action, and a local Railway CLI was unavailable. Deleting the service, changing replicas or changing volumes would exceed the preservation constraint and was not attempted. The coordinator inspected the permitted browser fallback and found a Railway login modal offering GitHub, Google and email; no authenticated cancellation action was available. The new deployment was **not canceled** and remained SUCCESS at the final connector readback.

An authorized operator must stop only deployment `7b92f6bb-5f9a-44b3-8b32-53873fa6b58a`, preserving the existing MinIO service, settings and volume. The next acceptable storage recovery requires an approved immutable existing MinIO image/artifact identity and a restorable backup before further application or migration actions. A successful health status alone does not close this release-identity defect. No unverified replacement image was selected.

## Migration evidence after PostgreSQL startup

Read-only table statistics now expose `public._prisma_migrations` with `liveRows=86`. This is a statistics estimate, not an exact `COUNT(*)`, migration-name listing, checksum comparison or failed/pending status query.

The connector exposes database health/statistics tools but no arbitrary SQL read query. Exact migration names and checksums were therefore not read. The historical December 9 successful 86-migration execution remains useful supporting evidence; the PR #261 candidate's two new migrations have **not** been run.

## Backup result: explicit workspace entitlement refusal

An authorized manual PostgreSQL pre-migration backup was requested with label **PRD-01 pre-migration 2026-12-10**. Railway refused it:

> Manual backups and backup schedules are only available for Pro workspaces. Nothing was backed up or changed.

The same response explicitly states that this workspace is not on Pro and repeating the call does not change the answer. Follow-up listing still shows no PostgreSQL backups or schedules. MinIO's earlier listing is also empty; its backup call was not repeated after the shared workspace restriction became known.

**No backup was created, no plan was upgraded, and no restore test was performed.** Backup acceptance now has a concrete input: an authorized existing external backup mechanism or a separate owner decision about native-backup entitlement. New migrations remain blocked on a recoverable baseline.

## Evidence and limits

Machine-readable actions, deployment IDs, bounded sanitized logs, volume readback, table statistics, current service state and the exact backup refusal are in `staging-recovery-2026-12-10.json`. The pre-boot inspection is in `staging-preboot-readiness-2026-12-10.json`.

Certificate material, internal host mount paths and query text are omitted. No application row data or secret values were requested. The recovery does not prove API readiness, private-storage authorization, scanner/mail health, OTP receipt, live AI, backup restoration or production acceptance.
