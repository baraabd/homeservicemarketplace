# Task 9 — compatibility, permissions and recovery on separate copies

**Status: PREPARED; operational execution NOT_RUN.** This procedure names required
observations and stop conditions. It does not supply missing credentials, select a
paid product, create a restore target, modify retained storage or grant production
acceptance. The original source volume and independently encrypted archive must
remain available throughout a candidate rehearsal.

## 1. Bind the approved inputs before starting a server

Record an independently reviewed target manifest containing source and destination
identities, the source-data acquisition window, backup digest/size and protected
decryption-key reference, target capacity, network isolation and exact executable
artifacts. Keep credentials, raw object names, signed URLs and IAM exports outside
Git and public CI reports.

The manifest must distinguish these resources:

| Resource          | Required identity and permitted role                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Retained source   | Exact provider/project/environment/service/volume and mount; preservation boundary and writer state independently observed            |
| Encrypted archive | Approved independent destination and immutable byte digest; successful decryption and completeness checks required                    |
| Recovery copy A   | Empty, dedicated restore root on the approved independent target; receives the archive and initially uses a known compatible artifact |
| Candidate copy B  | A different empty root/volume and service identity; receives a verified copy of A for candidate software/permission tests             |

Refuse a source/destination overlap, symlink alias, shared live volume, unexplained
pre-existing target contents or a target inferred solely from its friendly name.
Verify actual identities and mounts. Do not initialize, wipe, resize or change
ownership of the retained source to make the candidate start.

Quiesce application and administrative writers using the approved maintenance
procedure. Record a common database/object-store consistency boundary. Independently
deny payment/refund, SMTP, WhatsApp and other production egress from the copies;
stopping scheduled workers alone does not prevent immediate application sends.
Real hosted execution still requires the canonical release gates and explicit,
source-bound target authorization.

## 2. Establish preservation and the baseline on copy A

Acquire the original through the separately approved preservation route. Record
counts and digests before and after the acquisition while writers are quiescent.
Prove archive decryption and extraction into A before classifying it as a verified
backup. Preserve filesystem metadata and storage internal metadata required by the
selected server format. Test artifact architecture/libc compatibility before opening
a restored copy with it.

For all three application namespaces — public, portfolio staging and restricted —
record the following protected baseline:

- Root markers, namespace/bucket identity, bucket versioning, encryption and the
  availability of every referenced key version.
- Every object version and delete marker, latest-state ordering, byte count and
  SHA-256 digest; explicit mapping of source/restored version identities if a logical
  provider migration changes version IDs.
- User metadata/content type, tags, retention/holds, lifecycle and replication state,
  and relevant bucket/IAM permissions.
- Database references, pending uploads/scans, erasure/revocation markers, evidence
  holds and job/outbox state at the recorded consistency boundary.

Missing, changed or unexplained extra entries fail verification. A fresh successful
read of the latest object does not establish historical completeness. The R20
`verifyRestore` v1 function in `apps/api/src/infrastructure/storage/storage-inventory.ts`
compares latest live objects and reports `unexpected` separately from `ok`. Its
`ok` flag alone therefore cannot close this full recovery gate. Keep its existing
semantics; use the complete recovery-set evidence required by R36.

The vendor's [site recovery documentation](https://docs.min.io/aistor/operations/failure-and-recovery/recover-after-site-failure/)
distinguishes restoration with metadata/history from object-only `mc mirror`
recovery. Mirroring alone is not the independent original archive required here.

## 3. Prove the exact candidate on copy B

Select the candidate only after the owner has chosen the product and any entitlement.
Reopen current vendor advisories for the exact release. For the existing containment
candidate, prepare the artifact plan using independently authenticated immutable
upstream references, actual binary checksum/module metadata and the accepted guard
source. Run the existing offline checks:

```sh
node scripts/production/storage/minio-deployment.cjs --guard-digests
node scripts/production/storage/minio-deployment.cjs --check /secure/minio-artifact-plan.json
```

These commands read metadata only. Treat their returned build arguments as separate
argument values; do not evaluate JSON as shell code. Independently verify the clean
source checkout, Dockerfile, build provenance and resulting final image digest.
Retrieve the final image by digest again from the intended recovery environment to
prove it is recoverable. A matching OCI label, cached layer or bare digest string
is insufficient.

Before attaching B, run the image with no retained data and verify the actual binary,
runtime UID/GID, entrypoint, architecture and guard startup behavior. Then mount B
only. Verify that UID/GID `65532:65532` has precisely the required access for the
guarded candidate. A permissions failure must stop the rehearsal; any proposed
permission change is reviewed and tested on B, never improvised on the source or A.

If the choice is AIStor, the official
[OSS migration guide](https://docs.min.io/aistor/administration/upgrade-aistor-server/open-source-minio/linux/)
states that the transition is irreversible. Test it on B while retaining A and the
original archive. Rollback must recover a compatible copy with the original
artifact; do not run the old binary on a possibly migrated candidate volume.

## 4. Execute the network and application permission matrix

Use the chosen product's actual features. The repository AWS policy templates do
not automatically prove MinIO behavior. Conversely, `S3_PORTFOLIO_PRIVACY_MODE=minio`
is appropriate only for the verified MinIO contract; do not use it as an error
fallback for another provider. The vendor's
[S3 compatibility documentation](https://docs.min.io/aistor/developers/s3-api-compatibility/)
documents differences including unsupported ACL/public-access-block APIs.

| Probe on B                                                                                     | Required observation                                                                                                                                      |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verified storage HTTPS origin from the actual API network                                      | Trusted certificate/hostname, intended endpoint, no insecure TLS override or redirected credential disclosure                                             |
| Separate peer connects to guarded ingress                                                      | Expected permitted private route; no unintended public domain or TCP proxy                                                                                |
| Peer connects directly to backend/console and alternate IP families                            | Denied; inspect effective listeners as well as configured values                                                                                          |
| Unsigned-trailer header variants, duplicate values, query credentials and encoded object paths | Refused before the backend; harmless synthetic test payload only, no destructive exploit on retained objects                                              |
| Ordinary public/restricted adapter uploads through the guard                                   | Actual signed request, exact read-back bytes, correct content type, no unexpected trailer rejection; record complete/failed multipart behavior where used |
| Portfolio staging presign and create-only upload                                               | Authenticated privacy check before each attempt; policy change or inability to prove privacy stops new upload authorization                               |
| Anonymous and foreign-role access to staging/restricted data                                   | Denied through object endpoint and application routes, including old grants and revoked sessions                                                          |
| Public namespace                                                                               | Only deliberately published prefixes are exposed under the accepted application/CDN contract; moderated portfolio remains API-mediated                    |
| Application and worker principals                                                              | Required prefix access succeeds; bucket-policy modification and forbidden cross-namespace/version deletion fail                                           |
| Independent operator and evidence review                                                       | Authorized private read is audited and non-cacheable; unauthorized or revoked reviewer is denied                                                          |
| Process/configuration tampering and a child failure                                            | Guard fails closed; backend and proxy do not survive independently                                                                                        |

Use newly created disposable fixtures on B for write and denial tests. Avoid exposing
actual restricted files in logs or browser artifacts. Keep evidence limited to safe
counts, fingerprints, test identities and protected evidence references. The existing
R20 suites create and destroy their own disposable buckets and are not an operational
runner to point at a retained source or an arbitrary copied owner bucket.

## 5. Restore again, reconcile and decide

Stop B, record shutdown and any interrupted-write outcome, then recover a fresh
independent copy from the original archive using the approved compatible artifact.
Compare the complete baseline again, including historical versions, deletion/hold
state, permissions and database/object references. Previously deleted or revoked
content must remain unavailable.

Measure actual acquisition consistency, committed-write loss and elapsed recovery
time against owner-approved RPO/RTO. Do not infer PITR or a five-minute RPO from a
single archive. Run the customer/provider/admin journeys against the restored copies
with the accepted API/web artifacts, compatible schema and independent egress denial.
Do not invoke a prior application migrator as part of rollback.

The task can receive operational acceptance only when the evidence binds source,
artifacts, target identities, all required positive/negative results, complete
inventory comparisons and measured objectives, with no unexplained gaps. Record
`NOT_RUN`, `FAILED` or `BLOCKED` for missing evidence rather than replacing it with
successful source checks. Keep release approval separate from this procedure.
