# R37 bounded hosted execution controls

**Source preparation; real hosted acceptance remains blocked.** These programs
can execute the fixed protocols below only after independently approved inputs
and the unchanged canonical `g3-record.mjs --ready R37` succeed. They contain no
gate override, automatic policy approval, deployment, provider request or fault
injection command. CI runs local controls and disposable TLS fixtures only.

## Protocols and boundaries

| Entry point        | Implemented observation                                                                                                                                                                                                                                  | Remaining independent acceptance                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run-security.cjs` | API/web source and public configuration, actual served CSP/headers, fresh synthetic customer/provider/admin identities, role denials, finance access, restricted synthetic document integrity/cache controls, CORS, hidden metrics, negative CSRF logout | Browser cookie issuance, enforced browser behavior, AR/EN/RTL/mobile/keyboard, management ports, service identities, repository findings and image scans |
| `run-load.cjs`     | Normal/burst/post-burst-recovery phases on seven existing R27 read routes; exact signed counts, concurrency, paced rate, errors and nearest-rank p50/p95/p99                                                                                             | CPU/RSS/pools/queue/worker telemetry, controlled cold caches, two replicas, realtime reconnects/slow readers, authentic duplicate sandbox webhooks       |
| `run-failures.cjs` | Bounded before/during/after liveness and PostgreSQL/Redis readiness observations                                                                                                                                                                         | Actual approved fault controller, replica/mail/scanner/provider fault protocols, durable-effect comparisons, real on-call alert delivery                 |

The security protocol sends only one kind of POST: a CSRF-less logout of the
approved synthetic customer session, expecting `403 AUTH_CSRF_FAILED`, followed
by a successful authenticated read. If that guard is defective, this probe may
revoke that synthetic session. This exact possible effect must be approved as
part of the SECURITY protocol. No user is created and no login, message, upload,
payment, refund, payout, service restart or provider operation is performed.
Read endpoints can still generate normal access/audit records.

The failure runner never claims it injected a fault. It emits phase labels for
the independently authorized operator, requires actual dependency degradation
and recovery, and always retains `FAULT_CONTROL_NOT_IMPLEMENTED`. Healthy
before/after readings alone fail. Even observed recovery returns `INCOMPLETE`
and exit **2**; it cannot complete R37.

## Independent trust and prerequisites

The runner is a trusted operator process on a named, isolated machine. It is not
a service accepting untrusted users. Prepare these independently of the files
being verified:

1. A trusted approver's Ed25519 public-key fingerprint, and a different trusted
   deployment observer's fingerprint. Pins are explicit CLI arguments, never
   read from an authorization or accepted merely because a public key accompanies
   it. Fingerprints are SHA-256 of DER-encoded SubjectPublicKeyInfo.
2. A signed deployment observation from that observer, binding the exact target
   account/environment/region/service identities, all approved public IPv4 A
   records, source/tree, three image digests, effective API configuration
   fingerprint and public web configuration fingerprint. Its control-plane
   artifact digest/reference must describe an actual independently reviewed
   deployment observation, no older than 15 minutes when execution starts.
3. A separately signed authorization following
   [target-authorization.schema.json](target-authorization.schema.json), binding
   that deployment receipt, one exact protocol, target/release, dataset/session
   digests, budgets, UTC window, named approver/operator/stop owner, runner hostname,
   persistent nonce-directory path and operator evidence-signing key.
4. An Ed25519 operator private key matching the approved key. It is distinct from
   both approval/deployment keys. The operator and deployment observer must be
   different identities; operator and approver must differ too.
5. Three already provisioned active synthetic users with the stated roles and
   permissions, in a demonstrably isolated dataset. Supply only each user's
   current access and matching CSRF cookie; no refresh cookie. Cookie hashes
   cover the exact UTF-8 Cookie header. The SECURITY fixture also needs one
   clean provider-owned synthetic private document and its expected SHA-256.
6. A clean checkout of the exact source/tree being tested, full Git history, and
   the unchanged, accepted/verified G3 and READY_TO_START R37 assignment. The
   source must descend from the canonical frozen G3 base. Generated evidence,
   secrets and replay receipts must stay outside the checkout.

HTTP does **not** authenticate a Railway/GitHub account or container image digest.
Those facts are carried by the independently signed control-plane observation.
The runner separately observes API `/health/live` source SHA, web
`/build-info.json` configuration/source identity and the document CSP actually
served. Final acceptance must inspect the referenced deployment artifact; a
signed claim without that operational evidence is insufficient.

**Deployment-provenance adapter gap:** the accepted staging/platform contract
names distinct OCI API, migrator and web images, while the user's hosted web
application is a Vercel static deployment. There is currently no live
Railway/Vercel artifact-provenance adapter in this component. A signed OCI web
image declaration or a matching `/build-info.json` cannot establish that Vercel
delivered the same accepted build. The required platform/deployment artifact
mapping and independently verified delivery provenance remain unimplemented;
this task preserves the canonical image contract and does not relabel the
runtime/source/config probes as completed deployment validation.

No prices, approved target, user permissions, capacity budget, fault schedule,
on-call destination or key is supplied by this repository. The
[workload template](workload.template.json) deliberately contains invalid null
inputs, and cannot authorize traffic. For SECURITY, use no load profiles and
provide the synthetic document. For FAILURE_OBSERVATION, use no load profiles
and fill the supported dependency, external fault reference and observation
schedule. The schema documents syntax; the runtime additionally enforces
cross-field, signature, time, source, route and safety constraints.

## Signing format

Both authority documents are `{ "payload": { ... }, "signature": "..." }`.
`canonical()` in `authorize-target.cjs` recursively sorts object keys, preserves
array order and serializes finite JSON values without whitespace. Sign those
UTF-8 bytes with Ed25519, and encode the 64-byte signature as standard base64.
Payload/artifact digests use SHA-256; images use immutable `@sha256:` references.
No private key or generated authorization belongs in Git.

The deployment payload uses `schema: hsm.hosted-deployment/v1`, `observerId`,
`observedAt`, `targetSha256`, `releaseSha256`, `controlPlaneEvidenceSha256` and
`recordReference`. Its first two digests cover the canonical authorization target
and release objects. `deploymentSha256` covers this entire deployment payload.
`apiConfigSha256` identifies the approved effective-configuration evidence
including secret-version references, not disclosed secret values.

## Operator commands

Node **24.21.0** is required by the repository. No dependency installation is
needed to run these CommonJS controls. First inspect the signed input without
traffic; a valid signature is not G3/start authority:

```bash
node scripts/production/hosted-acceptance/authorize-target.cjs \
  --check /secure/r37/authorization.json /secure/r37/approval-public.pem APPROVAL_SPKI_SHA256
```

Create an owner-only inputs JSON with these absolute paths:

```json
{
  "authorization": "/secure/r37/authorization.json",
  "approvalPublicKey": "/secure/r37/approval-public.pem",
  "deployment": "/secure/r37/deployment.json",
  "deploymentPublicKey": "/secure/r37/deployment-public.pem",
  "operatorPrivateKey": "/secure/r37/operator-private.pem",
  "credentials": "/secure/r37/synthetic-cookies.json",
  "outputDirectory": "/secure/r37/evidence"
}
```

Pre-provision the authorization's nonce directory and the separate evidence
directory with mode `0700`. The runner requires Linux with mounted `/proc`:
receipt and evidence creation resolve children through the already opened
`/proc/self/fd` directory descriptor, so a path replacement cannot redirect a
write. Missing descriptor anchoring fails closed. Private key, inputs and cookies
require mode `0600` and current-user ownership. Files/parents cannot be symlinks; files must be
regular, bounded and not hardlinked or concurrently changed. The credentials
object has exactly `customer`, `provider` and `admin` string fields, each with
`<prefix>_at=...; <prefix>_csrf=...` in its approved isolated cookie namespace.

Only after all real prerequisites are satisfied, the selected runner's syntax is:

```bash
node scripts/production/hosted-acceptance/run-security.cjs \
  --inputs /secure/r37/inputs.json \
  --approval-key-sha256 APPROVAL_SPKI_SHA256 \
  --deployment-key-sha256 DEPLOYMENT_SPKI_SHA256
```

Use the analogous `run-load.cjs` or `run-failures.cjs` with a **separate signed
authorization/run ID and budget** for that suite. No flag changes the suite,
origin, port, public IP, method, route or gate. The supplied pins must originate
from an independently trusted authority, not a string copied from these input
files. No real execution has been performed by preparing these commands.

One-use receipts are created atomically and fsynced before traffic; they remain
after failure or crash. Do not remove them to repeat a run. Their signed absolute
directory and runner identity prevent selecting a new local counter directory.
Protect and retain this state independently; a privileged operator who can erase
the directory or steal the signing key is outside this process's trust boundary.

SIGINT/SIGTERM, authority/window change, duration, request, connection, byte,
latency or error-limit breaches abort remaining work and cancel in-flight calls.
Existing probes drain before evidence is signed. A killed process may leave only
its durable nonce receipt; that is incomplete evidence, never a successful run.
Start a new explicitly approved run after investigating and recovering safely.

## Network and budget semantics

Production uses exact HTTPS DNS origins, port 443 and only pinned public IPv4
addresses. Every connection resolves and validates the whole A-record set, then
connects directly to an approved address with the original Host/SNI and verified
certificate name/chain. No redirects, proxy URL, IPv6, compression, provider URL,
wildcard, metadata/link-local/private address, arbitrary headers/body or caller
fault command is accepted. TLS uses the pinned Node runtime's bundled public
roots and TLS 1.2 or newer. The test-only low-level transport seam is not exposed
by any production CLI.

Requests are globally paced by a monotonic clock with no accumulated burst
tokens. Every DNS/connection attempt reserves `maxResponseBytes + 65536` before
starting; unused capacity is not returned. This bounds admitted requests against
the signed `maxTotalBytes` and provides conservative header/connection overhead.
`responseBytes` is the actual bounded body count. This is **not** an exact TCP/TLS
wire-byte meter; a kernel/network egress quota is a separate operational control
if the owner requires a hard packet-level cap. Oversized responses, malformed
lengths, compression and timeouts stop the run; raw bodies, cookies and private
document bytes are never retained in its evidence.

Hard implementation ceilings are one hour, 50 starts/second, 16 connections,
2,000 requests, 256 MiB reservation total and 1 MiB per response. They are not
defaults or capacity promises. Every approved run must specify its own values
within these ceilings. The three load phases retain R27 names, with explicitly
approved counts/concurrency rather than copying historical R27 budgets. All
identity/security requests consume the same budget as workload requests.

## Evidence verification and honest outcomes

The output is an operator-signed `hsm.hosted-evidence/v1` envelope. Each observation
is hash chained and contains fixed probe identity, service/phase, monotonic
timing, status, response byte/digest, TLS/address provenance and sanitized error
code. The verifier recomputes phase statistics, count/rate/connection/byte/time
bounds, required probes and expected status semantics, and rejects unknown
fields, tampering, duplicate/missing probes, stale source/authority or invented
acceptance claims. HTTP response contents and session tokens are omitted.

```bash
node scripts/production/hosted-acceptance/verify-evidence.cjs --verify \
  /secure/r37/evidence/RUN_ID.json /secure/r37/authorization.json \
  /secure/r37/approval-public.pem APPROVAL_SPKI_SHA256 \
  /secure/r37/operator-public.pem /secure/r37/deployment.json \
  /secure/r37/deployment-public.pem DEPLOYMENT_SPKI_SHA256
```

Hosted verification additionally requires the original independent deployment
proof and the current unchanged G3/source provenance; a signature alone does not
grant fresh acceptance after records/source change. The shorter six-argument
verification form is for local-control evidence only.

`LOCAL_CONTROL_TEST` can never be promoted to `HOSTED_OBSERVATION`; all generated
test keys and local server results stay local evidence. `PASSED` means only that
the exact implemented protocol completed without findings. All reports retain
`hostedAcceptance: false` and their explicit coverage gaps. Exit 0 from a verifier
means integrity validated, not acceptance approval. R37/G3/G4 decisions remain
owned by their independent canonical gates.

## Local checks and primary API references

```bash
node --test scripts/production/hosted-acceptance/*.test.cjs
pnpm exec eslint scripts/production/hosted-acceptance --max-warnings 0
```

The Node APIs used here are documented in the pinned
[HTTPS](https://nodejs.org/download/release/v24.21.0/docs/api/https.html),
[HTTP](https://nodejs.org/download/release/v24.21.0/docs/api/http.html), and
[TLS](https://nodejs.org/download/release/v24.21.0/docs/api/tls.html) references.
Local OpenSSL generates disposable certificates for real loopback TLS tests;
neither those certificates nor any trust pin is committed as a hosted authority.
