# Task 9 — storage source audit and acceptance boundary

Reviewed on **2026-12-11** against source baseline
`1ae0f17c5711fde4213a82ca200b7858030e511e` and the scoped change accompanying this report.

**Production storage acceptance remains BLOCKED.** The source contains a temporary
MinIO ingress containment candidate. No patched storage product, paid entitlement,
retrievable hosted image, independent restore target or verified owner backup is
selected or established by this task. No hosted service, retained volume, credential,
bucket policy or object was changed.

## Security finding verified against primary sources

The [maintainer advisory](https://github.com/minio/minio/security/advisories/GHSA-9c4q-hq6p-c237)
identifies CVE-2026-40344, states that all releases through the final open-source
MinIO release are affected, and names AIStor `RELEASE.2026-04-11T03-20-12Z` as fixed.
The repository is marked archived on 2026-04-25. The
[updated GitHub reviewed advisory](https://github.com/advisories/GHSA-9c4q-hq6p-c237)
lists no patched OSS Go module and describes both the Snowball and query-credential
unsigned-trailer paths. These sources were reopened on the review date.

The source guard applies the documented unsigned-trailer containment. It does not
patch the MinIO binary or resolve other vulnerabilities in a subsequently selected
artifact. Write IAM restrictions alone are insufficient for this advisory. An
AIStor license or another storage provider remains an owner decision; neither was
chosen during this audit.

## Concrete source correction

`scripts/production/storage/minio-deployment.cjs` used `RegExp.exec` directly on
the JSON `minio.moduleVersion` value. A one-element array, including a nested array,
was coerced into a valid version string during validation but was returned unchanged
as an object-valued Docker build argument. The checker therefore accepted a plan
that violated its exact, typed artifact identity contract.

The validator now requires a primitive JSON string before parsing the version and
comparing its commit prefix. It refuses the malformed plan before emitting build
arguments or comparing deployment declarations. Valid plans and their canonical
fingerprints retain their existing behavior. This is a validation correction; it is
not evidence of an ingress exploit or a fix for CVE-2026-40344.

The regression suite covers both direct entry points and the actual file-based CLI.
Before the implementation change: **42 tests, 38 passed, 4 failed**. After the change:
**42 passed, 0 failed, 0 skipped**. Existing storage plan and CLI controls also passed
**18/18**. Exact commands and limitations are recorded in `local-validation.json`.
The two existing MinIO SDK/portfolio privacy suites also passed **30/30** locally;
their transport fixtures do not establish a real TLS handshake or hosted S3 state.

## Acceptance matrix

Paths in this table are relative to the repository root. A source test result is
not promoted into an observation of an independently operated service.

| Requirement                                           | Source and evidence reviewed                                                                                                                  | Result of this task                                                                                     | Remaining acceptance evidence                                                                                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supported, security-reviewed server                   | Primary advisories above; `infra/production/storage/minio/guard/README.md`                                                                    | OSS vulnerability and owner decision remain open                                                        | Selected provider/product, any required entitlement, current security review, approved exact artifact                                                                      |
| Containment before every request path                 | `infra/production/storage/minio/guard/nginx.conf`; `scripts/production/storage/minio-ingress.test.cjs`                                        | Source review found no additional bypass; native NGINX execution on this host is NOT_RUN                | Existing Linux CI must run the real NGINX suite on this PR; selected image and actual network require separate proof                                                       |
| No private-network backend bypass                     | `guard/start.sh`, `guard/nginx.conf`, readback checks                                                                                         | Explicit API/console loopback bindings, no console proxy, override refusal remain present               | Effective listeners, routes, TLS edge and direct-port probes from a separate network peer                                                                                  |
| Immutable and retrievable build                       | `guard/Dockerfile`; `scripts/production/storage/minio-deployment.cjs` and tests                                                               | 42 declaration/validation controls passed, including the corrected JSON type boundary                   | Retrieve exact upstream and final image digests, inspect provenance and architecture, build and run the actual image; verify the accepted source and Dockerfile separately |
| Ordinary application uploads remain signed            | `apps/api/src/infrastructure/storage/s3-minio-unsigned-trailer.spec.ts`; public/restricted S3 adapters                                        | The SDK and privacy suites passed 30/30 using local fixtures; execution details are in the local record | Real TLS plus selected-server upload/read proof, including expected unsigned-trailer refusal                                                                               |
| Private namespaces and least privilege                | `infra/production/storage/storage-plan.json`, its policy files, `s3-minio-privacy.spec.ts`, `r20-minio-portfolio-privacy.integration.spec.ts` | 18 plan/CLI controls passed; provider-specific privacy logic reviewed                                   | Effective provider policy readback and positive/negative role tests on an isolated copy using application principals                                                       |
| Recoverable original bytes and historical state       | `docs/production-readiness/prd-01/storage-recovery/MINIO_RECOVERY_PLAN.md`; `apps/api/src/infrastructure/storage/storage-inventory.ts`        | No original backup or restoration executed; historical findings remain historical                       | Encrypted independent backup, decrypt/extract proof, every object version/delete marker, metadata, keys, holds and no unexplained extras                                   |
| Safe upgrade/rollback and joined application behavior | `guard/README.md`; R36 requirements; the separate-copy runbook accompanying this report                                                       | Procedure prepared; actual rehearsal NOT_REHEARSED                                                      | Independent candidate copy, schema/artifact compatibility, cross-store consistency, role journeys and measured recovery objectives                                         |

The existing NGINX suite exercises an actual NGINX process with an **inert synthetic
SigV4 backend**, not MinIO. It checks case and duplicate-header variants, query
credentials, encoded paths, both IP families, preserved signed bytes, backend-port
denial, tampering and child shutdown. The current host has no NGINX executable and
no Docker; no pass was manufactured from a skipped or substituted service. The
existing `.github/workflows/staging-boundary.yml` Linux job installs NGINX and runs
that exact suite. This change adds no workflow or CI inventory entry.

The deployment checker deliberately reports `provenanceAuthenticated: false`,
`networkProbeExecuted: false`, `restoreVerified: false` and
`hostedAcceptance: NOT_EVALUATED` where applicable. Hashes and matching operator
declarations do not authenticate an image or prove that a network/restore test ran.
The declared `sourceSha` also requires independent correspondence to the actual
clean checkout and built image; this checker is not a Git or registry attestation
verifier.

## Decisions and evidence still needed

1. Select the storage product and support/security position, including an approved
   entitlement if the choice requires one. The guard alone does not close this item.
2. Identify an approved encrypted backup destination and a separately allocated
   restore host/storage root with adequate capacity and access. Neither is supplied
   by a local test fixture or by preserving the only retained volume.
3. Retrieve and authenticate the exact compatible source and candidate artifacts.
   A historical image digest without a pullable repository reference is incomplete.
4. Execute the compatibility, permissions and recovery checks in
   `COPY_COMPATIBILITY_RUNBOOK.md` on separately identified copies. Record actual
   failures as failures, including unsupported provider features.
5. Bind the resulting evidence to the same accepted API/web/database source and the
   financial, privacy and recovery acceptance gates. Development checks do not
   authorize bypassing G3 or granting a release sign-off.

The two owner choices above remain unresolved inputs, not requests to repeat
authorization for this already completed source audit and fix.
