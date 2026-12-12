# R37 retained risks and operational gaps

## External blockers

The canonical financial G3 gate remains BLOCKED. There is no independently
approved real target, target account/deployment receipt, operator/key set,
synthetic dataset/session/document, budget or test window in this work. No
hosted scan/load/fault/acceptance result is asserted.

The canonical staging/platform contract requires distinct OCI API/migrator/web
image identities, while the hosted frontend is a Vercel static deployment. No
live Railway/Vercel artifact-provenance adapter is implemented. Signed OCI
declarations, source-SHA responses and build-info are useful partial evidence;
they cannot prove the artifact Vercel actually delivered or complete deployment
validation. The missing mapping and independently verified delivered-artifact
proof remain production blockers, without weakening the existing image contract.

No approved platform fault-control adapter exists in the inspected source.
`run-failures` observes real readiness transitions only; it cannot attest that a
fault was deliberately injected, the correct replica/resource was selected or
an automated recovery worked. Actual alerts, queue/backpressure, durable effect
counts and scanner/provider safety remain unverified. Mail and scanner health
are intentionally not inferred from PostgreSQL/Redis readiness.

## Trust boundaries

Approval, deployment-observer and operator keys are independently trusted and
distinct. The trusted operator's private key, clock, machine and durable nonce
directory are outside this program's adversarial boundary. A privileged actor
can erase local state or sign false observations; the independent reviewer must
inspect the referenced actual control-plane artifacts and protected runner
records. The runner never claims hardware attestation or distributed replay
consensus.

Source, config and targets must remain stable for the approved window. Current
G3/source checks run at start and each phase; gate fingerprints are also checked
before requests and by a 250 ms watcher. HTTPS source/config are observed before
and after the protocol. Effective API secret versions and actual image digests
depend on the independent control-plane proof; there is no invented API for them.

Public IPv4-only containment deliberately refuses IPv6-only/private targets,
changing A-record sets and proxy-only environments. Add support only through a
separately reviewed transport and approval contract, never by disabling the
current checks. Direct requests use Node's bundled public roots; custom private
CAs exist only in the disposable local transport tests.

## Measurement limits

Normal/burst/recovery HTTP sample sizes are explicit. p95 is reported only with
at least 20 samples and p99 with at least 100. These empirical percentiles are
not confidence intervals or a capacity/SLO guarantee. There is no controlled cold
cache, host-resource observer, worker/pool/queue adapter or multi-replica realtime
protocol in this task.

The 64 KiB connection allowance plus full response reservation is conservative
admission accounting, not an exact network wire-byte counter. Oversized bodies
are aborted, but a peer can already have transmitted bytes buffered by the
network stack. An owner requiring hard egress policing must approve and verify
the separate kernel/network quota before a real run.

The restricted document probe requires an explicitly synthetic clean document.
Only its digest/length/status are retained. The negative CSRF probe may revoke
the one synthetic customer's session if the application has a defect; that
possible effect is explicit in the signed fixed SECURITY protocol.

## Evidence limits

Protocol doubles and a complete local TLS server exercise the harness, not a
hosted application, browser or real database. Failed, blocked or unexecuted
checks remain separate from passes. No report can set `hostedAcceptance` to true.
Current all-open security findings, deployed image scanning, full supported
browser journeys and independent financial acceptance remain separate.

No dependency, security suppression, approval bypass, permission grant, schema,
old migration or global timeout was modified to obtain a passing local check.
