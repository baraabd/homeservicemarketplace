# MinIO ingress containment candidate

**Repository candidate only. No hosted deployment, retained-volume operation,
backup or restore is performed by these files. The MinIO binary remains affected;
this guard implements a temporary request-level containment boundary.**

The [maintainer advisory](https://github.com/minio/minio/security/advisories/GHSA-9c4q-hq6p-c237)
requires rejecting `X-Amz-Content-Sha256: STREAMING-UNSIGNED-PAYLOAD-TRAILER` when
an upgrade is unavailable. The [updated GitHub advisory](https://github.com/advisories/GHSA-9c4q-hq6p-c237)
also describes the query-credential path and lists no fixed OSS module version.
Restricting write IAM alone does not remove this vulnerability. No AIStor upgrade
or alternative server is selected here.

## Boundary implemented

| Listener      | Binding                             | Role                                                                   |
| ------------- | ----------------------------------- | ---------------------------------------------------------------------- |
| NGINX ingress | IPv4/IPv6 port 9000                 | Sole non-loopback listener; applies the header denial to every request |
| MinIO S3 API  | `127.0.0.1:19000`                   | Reachable only through the co-located guard from other services        |
| MinIO console | `127.0.0.1:19001`, browser disabled | No guard route or externally reachable listener                        |

The existing separate storage TLS edge can continue forwarding to this service's
port 9000 after its own configuration and trust chain are verified. The guard does
not replace that TLS edge: application S3 transport still requires HTTPS. Neither
the storage service nor the TLS edge should acquire a public domain/TCP proxy for
the current API-mediated upload topology. Other services on the private network
cannot bypass the filter by addressing the MinIO backend port directly.

`nginx.conf` applies a server-level denial before location selection, irrespective
of method, bucket, object path, Snowball metadata or Authorization header. The
case-insensitive substring match catches duplicate/comma-separated values in
NGINX's combined request-header variable. It does not merely filter a Snowball
route. The affected [MinIO auth selector](https://github.com/minio/minio/blob/7aac2a2c5b7c/cmd/auth-handler.go)
reads this header even when credentials come from the query string; percent-encoded
object paths or query-credential names therefore cannot select a route around the
denial. A marker appearing only in a query parameter does not select that affected
header-based auth type.

Ordinary SigV4 requests retain their Host (including port), encoded URI, query,
Authorization header and payload. The signed streaming marker remains allowed.
The proxy neither implements authentication nor grants bucket access; MinIO must
still enforce both. Health requests use MinIO's actual readiness path through the
same proxy. No independent unconditional health response masks a dead backend.

## Application upload compatibility

Use the reviewed application source with explicit `S3_PORTFOLIO_PRIVACY_MODE=minio`.
The installed AWS JavaScript SDK otherwise selects optional checksum trailers for
streamed file uploads; its unsigned-trailer marker is correctly rejected by this
guard. Both HSM S3 adapters now select `requestChecksumCalculation: WHEN_REQUIRED`
only in explicit MinIO mode. Other providers and response-checksum validation retain
their existing behavior. This does not disable SigV4 or the production HTTPS
requirement; do not strip the marker in the proxy or weaken its denial.

For streamed MinIO PUTs this uses `UNSIGNED-PAYLOAD`: the SigV4 request signature
remains, but that field does not cryptographically bind the payload bytes and the
optional request CRC is omitted. Verified TLS and the application's existing
storage authorization/integrity checks remain necessary. Response validation is
unchanged.

The actual-SDK regression captures the serialized request at an inert transport,
checks exact bytes and independently verifies its SigV4 signature. It also checks
default-provider behavior and pre-consumption failure cleanup. That is not a TLS
handshake or a real MinIO upload receipt. The guarded image and deployed API still
need a joined upload/read test over the verified storage TLS edge.

AWS documents the [request checksum modes](https://docs.aws.amazon.com/sdkref/latest/guide/feature-dataintegrity.html).

## Artifact inputs: fail before starting storage

The Dockerfile has **no default MinIO or NGINX image**. Both must be explicit
registry references ending in `@sha256:` plus the complete digest, with reviewed
provenance. Run the offline checker before any build:

```sh
node scripts/production/storage/minio-deployment.cjs --guard-digests
node scripts/production/storage/minio-deployment.cjs --check /secure/minio-artifact-plan.json
```

The plan has exactly these fields. Empty, unknown and placeholder values fail:

| Field                                        | Required content                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `schemaVersion`                              | `1`                                                                                      |
| `sourceSha`                                  | Full HSM source commit for the guard build                                               |
| `minio.image`                                | Existing immutable source image containing `/go/bin/minio` and its Go metadata reader    |
| `minio.binarySha256`                         | Independently recorded SHA-256 of that exact MinIO binary                                |
| `minio.moduleVersion`                        | Exact embedded Go pseudo-version; never `latest` or inferred from a cached build layer   |
| `minio.sourceCommit`                         | Full MinIO source commit matching the module's commit prefix                             |
| `minio.provenanceSha256`                     | Hash of the reviewed source-image/build provenance record                                |
| `nginx.image`                                | Existing immutable NGINX runtime image, with `/usr/sbin/nginx`, POSIX shell and `setsid` |
| `nginx.provenanceSha256`                     | Hash of the reviewed NGINX image provenance record                                       |
| `guard.configSha256`, `guard.launcherSha256` | Exact hashes emitted from the current checked-in files                                   |

The result includes typed Docker build arguments and a canonical plan fingerprint.
Pass those values as individual arguments, without shell evaluation, to a build
using `infra/production/storage/minio/guard/Dockerfile` and repository-root context.
This document supplies no image reference or binary checksum to substitute for the
missing reviewed hosted artifact.

The source stage verifies the binary hash and actual embedded MinIO module. It
does not run `go install`, resolve a floating release, download another binary or
replace a failed artifact. The runtime stage verifies the copied binary and guard
file hashes and runs `minio --version` before any volume is present. If copying a
Go-image binary into the selected NGINX runtime fails because of libc or architecture
compatibility, the build must stop. Select a verified compatible artifact through
the recovery decision; do not add an unverified rebuild fallback.

The built bundle records checksums for MinIO, NGINX, `setsid`, the launcher and the
configuration. Startup verifies those checksums before invoking MinIO. It refuses
root execution, command arguments and a conflicting `PORT`. It ignores inherited
listener/config-file overrides and forces the loopback bindings. There is no
environment-generated NGINX configuration or executable startup-command input.

**Hash matching and OCI labels do not authenticate provenance.** The offline
checker reports `provenanceAuthenticated: false`; it compares supplied records,
not registry attestations. Docker resolves `FROM` before its `RUN` checks, so the
precheck and provenance review must precede the build. Verify the resulting image
provenance separately and use its final digest, never just a matching revision label.

## Non-destructive deployment comparison

After building and reviewing an artifact, the same checker can compare independently
selected expected target metadata against sanitized effective readback:

```sh
node scripts/production/storage/minio-deployment.cjs --check-deployment \
  /secure/minio-artifact-plan.json /secure/minio-expected-target.json \
  /secure/minio-effective-readback.json
```

The expected target contains exactly `image`, `projectId`, `environmentId`,
`serviceId`, `volumeId` and `storageTlsOrigin`. The image is the final guarded
image digest; the origin is the existing HTTPS storage edge. Do not copy unreviewed
observations into the independent expected record merely to make them match.

The readback has `schemaVersion: 1`, the same image/project/environment/service and
TLS origin, `sourceSha`, `artifactPlanSha256`, `entrypoint`, `command`, `user`,
`apiAddress`, `consoleAddress`, `ingressPort`, `publicDomains`, `tcpProxies`,
`volume: { id, mountPath }`, and hashes named `imageProvenanceSha256`,
`networkEvidenceSha256`, `tlsEvidenceSha256`. These represent the actual image,
effective provider settings and inspected listeners/probes, not desired settings.

The checker refuses changed identities/volumes, startup overrides, non-loopback
backends, public domains/TCP proxies, a different port, missing evidence references,
or a mount other than the existing `/data`. It never opens a volume or performs a
network request. Even a match reports `hostedAcceptance: NOT_EVALUATED`,
`networkProbeExecuted: false` and `restoreVerified: false`. A supplied hash does not
prove that the referenced observation is complete or authentic.

## Preservation, identity and shutdown requirements

The image uses UID/GID `65532:65532` and does not declare/create a Docker volume,
initialize storage, change ownership or run bootstrap/migrations. Existing data
must be compatible with that identity. **Do not chown/chmod the only retained volume
to make this candidate start.** Establish the preservation/copy-restore decision
and verified artifact compatibility first. The current native-backup entitlement
refusal and missing restorable backup are not resolved by this code.

The supervisor checks NGINX syntax before starting MinIO. Each child has its own
process group, so NGINX workers are terminated even if their master dies. A child
exit removes the other service and fails the supervisor. TERM/INT/HUP initiate
termination of both groups; after at most ten seconds the supervisor uses KILL for
remaining children. Verify a platform stop grace longer than that interval, with
scheduling margin, before deployment. Quiesce writes before planned replacement.
This bounded process shutdown is **not proof that an in-progress write completed**,
that an abrupt termination preserves every object, or that a backup can be restored.

For a disposable container test, a read-only root filesystem, a bounded `/tmp`
tmpfs, dropped capabilities and no-new-privileges can be applied by the test runner.
These are not claimed as already configured or supported provider settings.

## Verification and explicit limits

```sh
node --test scripts/production/storage/minio-deployment.test.cjs
HSM_MINIO_TEST_NGINX=/usr/sbin/nginx \
  node --test scripts/production/storage/minio-ingress.test.cjs
```

The process suite requires actual NGINX, Linux and a non-root test user; absence is
a failure, not a skipped pass. It records the actual NGINX executable hash/version,
tests both IP families, duplicate headers, query credentials, encoded paths,
normal signed requests and the signed streaming marker, and verifies that rejected
requests never reach the backend. A real non-loopback interface tests direct-backend
and console denial. The suite also checks bundle tampering, inherited override
attempts, supervisor TERM, and the death of each child (including NGINX workers).

The backend is an inert synthetic SigV4 fixture. It never opens `/data`, and is not
a full S3/MinIO compatibility test. The existing R20 MinIO fixture remains test-only.
The actual guarded image build, approved artifact retrieval, retained-data format
compatibility, effective hosted topology/TLS, SDK upload compatibility, restoration,
and the full application journeys remain separate acceptance evidence.

Primary sources were checked on 2026-12-10. NGINX forwarding semantics are documented
in its [proxy module](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass)
and [map module](https://nginx.org/en/docs/http/ngx_http_map_module.html#map); the
process tests, rather than a configuration-only assertion, verify the selected
NGINX binary's behavior.
