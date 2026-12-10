# R18 — Rollback runbook

Not rehearsed: no hosted target (`HOSTED_ENVIRONMENT_BLOCKED`). A rehearsal on
staging is a launch requirement (`GO_NO_GO.md`).

## Application rollback

1. Stop: the current staging launcher always runs `api-migrate`. Do not use
   an old release JSON with `--apply` as an application-only rollback.
2. Use a reviewed migration-free rollback path for the prior accepted API/web
   digests after the specific rollout is authorized. Prove compatibility against
   the actual forward schema before cutover; retain migration history and the
   migrator digest as lineage without running the previous migrator. This
   runbook does not provide an implemented migration-free launcher switch.
3. Wait for `/health/ready`; repeat the smoke.
4. Record the time, digests and reason.

## Schema problems

- A migration that failed part-way: stop, keep the application on the
  previous digests, and ship a forward-fix migration. Never edit applied
  migrations or reverse them by hand.
- Data damage: restore to an isolated database first
  (`BACKUP_RESTORE_EVIDENCE.md`), compare, and decide with the owner before
  any production restore.

## Web

The web image is static and hashed per build. Rolling back the image restores
the previous bundle. The app registers no service worker, so no stale worker
cache must be cleared; an open tab picks up the restored bundle on its next
navigation or reload.

## Rehearsal to record

Deploy release N, then N+1, then roll back to N on staging; record each
digest, the elapsed time and the smoke results.
