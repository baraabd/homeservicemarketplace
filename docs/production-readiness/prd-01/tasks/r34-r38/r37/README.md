# R37 — bounded hosted acceptance runtime preparation

**Mode A. Source implementation is authorized; real hosted execution and R37
acceptance remain BLOCKED.** The current user instruction and coordinator lease
authorize this source work beyond the historical documentation-only R37 record.
They do not grant target access, financial G3 acceptance, fault-control authority
or a deployment approval.

Base: `1ae0f17c5711fde4213a82ca200b7858030e511e`. Branch:
`test/r37-hosted-acceptance-20261211`. Final source/tree identity is the normal
commit/PR head, not a self-referential value written into this document.

## Delivered source

The seven small-purpose CommonJS modules share one authority validator, bounded
HTTPS transport, scheduler and evidence format. Three fixed runners implement
the available protocol surface; they do not accept arbitrary target URLs, shell
commands, SQL, provider destinations or fault-control endpoints.

| Component                 | Result                                                                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Independent authorization | Exact target/account/service/IP/source/tree/image/config/window/dataset/session/budget/operator binding, with independently pinned Ed25519 approval and deployment-observer keys                           |
| Runtime authority         | Exact pinned Node; clean matching source/tree; unchanged real `g3-record.mjs --ready R37`; canonical frozen-base ancestry; record fingerprint checked between phases, before requests and during execution |
| Replay safety             | One approved suite per run ID; named runner and signed persistent directory; atomic/fsynced one-use receipt retained after abort/crash                                                                     |
| Target containment        | Canonical HTTPS/443, public IPv4 pins, DNS-rebinding rejection, TLS chain/name verification with bundled roots, no redirect/compression/provider endpoint                                                  |
| Workload safety           | Global monotonic pacing, connection/request/conservative byte reservations, request/run/window timeouts, cancellation and latency/error stops; in-flight requests drained before evidence                  |
| Security observations     | Existing API/web identity, served CSP, CORS, current synthetic roles, private document, finance/admin boundaries and negative CSRF logout                                                                  |
| Load observations         | Signed normal/burst/recovery phase counts/concurrency over seven real R27 read routes; measured sample sizes and honest percentile limits                                                                  |
| Failure observations      | Real HTTP before/during/after liveness/dependency observations; no invented fault injection or automatic recovery command                                                                                  |
| Evidence                  | Operator signature, ordered hash chain, exact probe/status/phase semantics, computed statistics/budgets, source/runtime/gate/deployment provenance and tamper rejection                                    |
| CI                        | New local-control workflow; no target secrets, hosted run, provider operation or deployment                                                                                                                |

Operator contract and commands:
[infra/production/hosted-acceptance/README.md](../../../../../../infra/production/hosted-acceptance/README.md).
Exact file lease: [OWNED_FILES.md](OWNED_FILES.md).
Executed checks: [ACCEPTANCE.md](ACCEPTANCE.md) and
[LOCAL_VERIFICATION.json](LOCAL_VERIFICATION.json).

## Authority and acceptance states

`authorize-target --check` proves only that the supplied signature/shape/time
inputs are valid. Every production runner independently invokes the actual G3
command; no environment variable, test flag, local double or report can substitute
for it. The canonical command currently exits **1**, reporting
`FAIL R37 is not authorized to start`.

Local protocol tests always emit `LOCAL_CONTROL_TEST`. Actual future target
observations use `HOSTED_OBSERVATION`, with verified TLS provenance and an
independent deployment receipt. Neither grants acceptance. All reports retain
`hostedAcceptance: false` and their explicit coverage gaps. A passed fixed
protocol is source/component evidence, not a full R37 result or a G3/G4 decision.

The API source and public web configuration are observed over HTTPS. Account,
service, image and effective API configuration facts are supplied by a separately
signed, recent control-plane observation; they are not falsely inferred from an
HTTP response. Its referenced artifact still requires real operational review.

The canonical deployment contract requires distinct OCI API/migrator/web image
identities; the actual hosted frontend is a Vercel static deployment. No live
Railway/Vercel artifact-provenance adapter exists here. Signed image declarations
and matching build-info cannot prove that Vercel delivered the accepted build.
The platform/artifact mapping and actual delivery-provenance acceptance remain
blocked; the canonical OCI contract has not been replaced or relaxed.

## Remaining work that blocks R37

1. Complete canonical independent G3 financial acceptance/publication and the
   exact R37 assignment; supply an owner-approved isolated hosted target,
   deployment observation, synthetic accounts/dataset/document, window, budgets,
   operator/stop owner and independently trusted keys.
   Implement and verify the missing Railway/Vercel delivery-provenance adapter,
   including the explicit mapping from the accepted OCI contract to the Vercel
   static artifact; declarations alone cannot close deployment acceptance.
2. Provide an actual authorized fault adapter for the selected hosting platform
   and targets. Redis/PostgreSQL health observation cannot prove replica,
   mail/scanner/provider failure injection, safe automatic recovery or unchanged
   durable financial/notification effects. `FAULT_CONTROL_NOT_IMPLEMENTED`
   deliberately remains a blocker even when degradation/recovery is observed.
3. Supply actual CPU/RSS, pool, worker-lag and queue telemetry/threshold adapters,
   controlled cold-cache measurements, two-replica reconnect/slow-client and
   authentic duplicate sandbox-webhook protocols. The bounded HTTP runner alone
   cannot establish hosted capacity or those stop conditions.
4. Execute the supported browser matrix, AR/EN/RTL/mobile/keyboard/private preview,
   cookie issuance and actual browser CSP enforcement on the final deployed SHA.
5. Execute real on-call alert/receipt/recovery/runbook acceptance, management-port
   and service-identity checks, current repository finding inventory and final
   image scans. Local TLS tests are not evidence for these controls.

Byte reservations bound admitted HTTP work and include a conservative 64 KiB
per-connection allowance. They are not an exact TCP/TLS wire-byte meter. A hard
network egress quota, if required by the approved test authority, must be supplied
by the runner/network environment and independently verified.

No new dependency, migration, business policy, application module, capability
grant or shared gate record is introduced. Existing R26/R27 tests and budgets
remain unchanged. The source does not send provider messages or make a hosted
request in CI.

## Coordinator integration

Publish this component as its own R37 task PR, run final-head required CI/CodeQL
and exact-tree secret scanning, and integrate its new workflow into the shared
CI inventory if that inventory requires every workflow. The new check is
**R37 local execution and evidence controls**, in
`.github/workflows/hosted-acceptance-controls.yml`.

The coordinator retains all remote publication/merge and release authority.
Merging tested source does not close the listed operational gaps or mark R37,
G3, Wave 4 or G4 accepted. Re-run every applicable accepted protocol against the
integrated final source/images and retain the independent hosted evidence.
