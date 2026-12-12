# R37 rollback and cancellation

These are opt-in operator scripts and local-only CI. No application deployment,
data migration or live configuration is changed by this source patch.

To roll back source, revert the R37 task commit/PR through normal review. Keep
the canonical G3/R37 execution gates unchanged and retain previously generated
artifacts/nonce receipts. Do not delete receipts to enable a retry: even an
aborted or crashed attempt consumed its authorization, and a new run needs a
new independent signed budget.

During a future approved run, SIGINT/SIGTERM or any safety-limit breach cancels
in-flight requests and stops scheduling. The runner drains issued requests and
writes signed failure evidence when the process can finish. SIGKILL, disk
failure or loss of the machine can prevent a final report; the durable claimed
nonce then records an incomplete run, not acceptance. Missing evidence blocks
promotion.

The failure-observation runner does not mutate a dependency and therefore has
no recovery command to execute. The separately approved operator/fault adapter
must own the real recovery/stop procedure and its bounded target. Healthy
readiness after an outage is an observation, not proof of durable-state safety.

Normal access/audit records and a possible synthetic session revocation from a
broken CSRF boundary are not erased. Preserve their evidence and have the
fixture owner re-establish that isolated session only under a new authorized
run. No ledger rewrite, automatic refund/payout, broad environment cleanup or
shared-resource reset is part of rollback.
