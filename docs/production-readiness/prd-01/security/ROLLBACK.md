# Corrective rollback limits

This delivery changes source and CI preparation only. It adds no migration and does not start a hosted rollout.

Revert an application defect through a protected corrective PR with the same acceptance boundary. Reverting the current-membership checks would restore the stale-admin read exposure, so keep those checks or provide an independently reviewed equivalent. Preserve session ownership, revocation, standing and current-role denial while diagnosing a regression.

The session lookup has no schema change and returns the previous interface. If the SQL implementation needs replacement, retain per-request standing verification and the unchanged measured R27 budget; do not introduce a positive cache or weaken authorization.

Keep the finite notification preference contract and strict validation. A rollback must not add reflected arbitrary fields or alter CSRF/ownership behavior.

The MinIO guard is not deployed by this PR. If a later explicitly authorized rollout fails, do not remove its request filter to restore availability. Quiesce writes and use the accepted storage recovery procedure, exact artifact and independently verified copy. Never substitute `latest`, upgrade/downgrade the sole retained volume, or infer compatibility from an unchanged volume identifier. The SDK compatibility option and ingress policy must be validated together before rollout.

The current staging launcher always executes `api-migrate`; running an old release manifest with `--apply` is not an application-only rollback. R36 still requires a reviewed migration-free application procedure and isolated recovery evidence. These documentation corrections do not implement that missing path.
