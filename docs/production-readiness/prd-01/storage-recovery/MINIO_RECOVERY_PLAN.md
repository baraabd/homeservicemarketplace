# PRD-01: MinIO preservation and immutable restoration plan

## Reconstruction notice

This report was reconstructed on 2026-12-10 after the executor reset removed the original scratch files. Its factual basis is the retained conversation's provider outputs, source inspections and prior report. It is **not a byte-identical recovery of the original report or a new Railway runtime inspection**. The official security advisory and irreversible-migration warning were opened again during reconstruction.

The previous packet was recorded at **2026-12-10 15:51:57 UTC**. The exact restoration metadata and file digests are in [RESTORATION_MANIFEST.json](RESTORATION_MANIFEST.json). No runtime change, source edit, audit-validator implementation, backup or restore was performed during reconstruction.

## Decision and immediate scope

Keep the retained MinIO volume preserved. Do not redeploy the floating template. An earlier final image digest has been identified, but its pullable repository reference, retained registry artifact and binary metadata remain unverified. A digest pin alone also leaves a published MinIO security finding unresolved.

A preservation route using the **same existing Railway service and volume** is reviewable. It requires a maintenance-only container, authenticated read/export access, an approved encrypted backup destination and an **already available independently isolated restore host**. Those inputs were not established in the original investigation. If no suitable existing destination exists, the no-new-resources restriction leaves actual restore proof blocked.

The coordinator subsequently reported that develop's 13 required checks were configured and PR #261 merge preparation was underway. This reconstruction does not re-audit those GitHub actions or preserve the earlier administration-blocked claim as current status. Storage evidence remains a separate release requirement.

## 1. Exact target and historical state

| Item                                            | Retained observation                                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Inspected source                                | `1860f09c6695930bacc7dae8370cc6998b4e9a39`                                                                               |
| Railway project                                 | `df652344-efe8-4915-9156-411711e5d817`                                                                                   |
| Staging environment                             | `621b44d1-dc9b-4946-8b5f-43096f41b74d`                                                                                   |
| Object-store service                            | `134cd0ae-9a69-476b-a41a-2c809929989c`                                                                                   |
| Retained volume                                 | `63475326-bad5-4f9f-b413-bf5d38fb8555`, mount `/data`, 1024 MB, `asia-southeast1-eqsg3a`                                 |
| Template source                                 | `railwayapp-templates/minio`, commit `4a260461496f2ecd60944a51e6df6dabc073720f`                                          |
| Incident deployment                             | `7b92f6bb-5f9a-44b3-8b32-53873fa6b58a`                                                                                   |
| Last independently observed status before reset | **REMOVED**, provider update `2026-12-10T15:15:31.494Z`                                                                  |
| Service readback before reset                   | Service and volume present; no active latest deployment or staged patch; no direct service/custom domains or TCP proxies |

The earlier 14:06 capture recorded an online, unaccepted image. The later REMOVED observation supersedes its use as current state, but does not erase the mounted-volume incident. The incident image mounted the retained volume at `2026-12-10T14:03:01.824656855Z`. No observation here proves that the stored bytes were unchanged, damaged or compromised.

## 2. Image identity: three distinct artifacts

| Deployment / build                           | Final OCI manifest digest                                                 | Module evidence                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Nov9 `20cc96eb-f9b3-4528-b71e-cb39527a3e37`  | `sha256:72b07df2f5719fc23a065f561dd9eacc429d6774e61059cd6dcf100cff42c528` | Build log explicitly downloaded `v0.0.0-20260212201848-7aac2a2c5b7c`                |
| Nov12 `3290b2ec-0777-4380-9b73-60a1988a123f` | `sha256:25d2ebbf4dec97d238fa906eef0cd08f1d798e7e81c397ee68d5a73bf4db786a` | Go-install layer **cached**; embedded module **UNKNOWN**                            |
| Dec10 `7b92f6bb-5f9a-44b3-8b32-53873fa6b58a` | `sha256:3967d1dfa65be720cba17c26331fca592826a72623a2bc3d93871d324b664a28` | Build log explicitly downloaded the same module as Nov9; runtime reported Go 1.27.5 |

**Do not claim that Nov12's cached binary contains the Nov9/Dec10 module.** The retained evidence supports that as neither an observed binary fact nor a security exemption. The original source SHA and a cache hit do not identify the embedded binary. Retrieval and independent binary inspection remain required.

The template used `golang:latest` and `go install github.com/minio/minio@latest`. Identical template source did not yield identical images. These other hashes must not be substituted for a final image digest:

- Source snapshot: `sha256:a925d74cc656dbbf9b6af1f9316b5248cf6278bdac7f1201c708abb9bafc0d2a`.
- Dec10 Go base: `sha256:a9a48511c94092783cd3f8021dc1588e1a8c38c7a1a1365dc14014785c9da7bc`.
- Nov12 Go base: `sha256:ec47ea3725fea0cc88f6de94919aef19f40f12fc1ec0e2d1b3426dbf15ecca04`.

The provider's `canRedeploy` and `canRollback` flags do not prove immutable-artifact reuse. The bounded log-query selectors and retained relevant rows are in [minio-provenance-2026-12-10.json](minio-provenance-2026-12-10.json).

### Repository baseline

The prior source review found only a **TEST-ONLY** R20 MinIO fixture: `RELEASE.2025-10-15T17-29-55Z` with Go 1.24.8. The acceptance report records only abbreviated image ID `sha256:95bcf42b547f…`. Its build/runtime base images are version tags rather than immutable digest pins.

Relevant paths, to be reopened after the coordinator restores the repository:

- `apps/api/test/integration/r20-storage/fixture/Dockerfile.minio`
- `scripts/ci/install-minio-fixture.sh`
- `docs/production-readiness/r20/ACCEPTANCE.md`
- `infra/production/storage/minio/README.md`

The fixture is neither an approved hosted image nor a proven safe downgrade for a volume already mounted by a newer build.

## 3. Security decision before server restoration

The maintainer's [GHSA-9c4q-hq6p-c237 advisory](https://github.com/minio/minio/security/advisories/GHSA-9c4q-hq6p-c237) identifies unauthenticated object-write risk and names AIStor `RELEASE.2026-04-11T03-20-12Z` as fixed. The [GitHub reviewed module record](https://github.com/advisories/GHSA-9c4q-hq6p-c237) includes the observed Nov9/Dec10 module and lists no fixed OSS module. These pages were verified again during reconstruction. No exploit was run, and no data-compromise finding is asserted.

The maintainer also describes rejecting unsigned-trailer requests at the reverse proxy as a temporary mitigation. This packet does not implement that mitigation or establish coverage of every request path. Restricting WRITE grants alone is explicitly insufficient. Public traffic must not resume merely because an image is pinned or a bucket policy appears private.

AIStor Free is a possible single-node staging candidate subject to an active entitlement, terms and compatibility review. The [official OSS migration guide](https://docs.min.io/aistor/administration/upgrade-aistor-server/open-source-minio/linux/) explicitly says the change is permanent and cannot be reversed. **No in-place AIStor upgrade is authorized by this plan.** Rehearse on a copy while retaining an independent original archive.

The [AIStor thresholds](https://docs.min.io/aistor/reference/aistor-server/thresholds/) describe single-node/single-drive as non-production testing/evaluation. A successful staging rehearsal on the existing one-volume topology cannot certify production resilience.

Before accepting any eventual image, bind a complete retrievable `repository@sha256:<64 hex>` to its vendor release/source, architecture, binary identity and current security review. A source build must pin its module/source and all build/runtime bases, verify checksums and record the final OCI digest. Rebuilding the archived OSS module with fixed toolchain versions does not remove its application vulnerability.

[Railway services documentation](https://docs.railway.com/services) permits public registry images; private registry deployments require Pro. No paid upgrade, new registry resource or publishing of private source is proposed.

## 4. Preservation plan using existing resources

### A. Review maintenance-only execution on the same service

Prepare a proposed image/startup that runs no MinIO, bootstrap, migration or application. It must not write into `/data`, expose object data or listen on MinIO's API/console ports. Require verified read/export utilities and a distinct maintenance health signal; do not make a disabled or misleading readiness check appear to certify storage.

The staged change must preserve the exact project, environment, service, volume, mount and region listed above. Scope any necessary source/start/health changes explicitly and inspect the complete diff before accepting it. Preserve all unrelated services and the existing production staged patch. Keep the staging API, storage bootstrap and storage TLS proxy stopped, and independently verify that no writer remains.

[Railway SSH](https://docs.railway.com/cli/ssh) documents file transfer through a running container and its mounted volume. [Directory download](https://docs.railway.com/cli/volume) is supported, but no offline export bypass was established. A retained volume with a REMOVED deployment does not by itself establish file access. The maintenance proposal is an engineering use of supported primitives, not an already demonstrated provider recovery feature.

If the platform cannot run that scoped container safely on the existing attached volume, stop at this gate. Do not detach, replace, resize or reset the original volume.

### B. Export, encrypt and verify

Use supported authenticated transfer with explicit service/project/environment selectors. Do not print credentials, change grants, weaken TLS, create accounts or expose a new public endpoint.

The following is a **review template**, not a tested or executed command. First confirm authentication, binary-safe transfer, the maintenance image's tar features and the approved destination. Neither encryption nor an exit status alone proves archive completeness.

```bash
set -euo pipefail
set -o noclobber
umask 077
: "${HSM_BACKUP_DIR:?approved existing backup destination required}"
: "${HSM_BACKUP_RECIPIENT:?approved backup encryption recipient required}"
test -d "$HSM_BACKUP_DIR"

RAILWAY_CALLER=skill:use-railway@1.3.5 \
RAILWAY_AGENT_SESSION=prd01-minio-preservation \
railway ssh \
  --project df652344-efe8-4915-9156-411711e5d817 \
  --environment 621b44d1-dc9b-4946-8b5f-43096f41b74d \
  --service 134cd0ae-9a69-476b-a41a-2c809929989c \
  -- tar --one-file-system --numeric-owner --acls --xattrs -C /data -cpf - . \
  | age --encrypt --recipient "$HSM_BACKUP_RECIPIENT" \
      > "$HSM_BACKUP_DIR/object-store-2026-12-10.tar.age"
```

Include internal metadata, all bucket data and permissions. Keep archives, raw filenames, keys and IAM exports in protected storage, outside Git, public CI artifacts and chat. Record source identity, actual maintenance image, acquisition window, encrypted digest/size and protected key-reference identifiers. Compare source counts/digests before and after the read while no writer runs. Prove decryption and extraction into a separately identified copy before calling the export a verified backup.

Native manual backup previously failed because the workspace was not Pro. Do not retry the same plan restriction or upgrade the plan. [Native restore](https://docs.railway.com/volumes/backups) stages a new volume and detaches the old one; that is outside this preservation route.

These are insufficient substitutes: an archive kept in the same live volume, an inventory without bytes, a source snapshot, an unverified scratch folder, or `mc mirror` alone. [MinIO's recovery documentation](https://docs.min.io/aistor/operations/failure-and-recovery/recover-after-site-failure/) states that mirroring covers latest objects rather than version history and metadata.

### C. Restore into an already available independent target

Before extraction, identify the actual destination host, storage root and network; prove they differ from staging and production and have approved access, encryption and capacity. No new resource is provisioned under this scope.

Extract into an empty dedicated copy without overwriting existing data. Verify complete content/metadata before booting a storage process. Start a known compatible immutable image on the **copy only**. If the historical artifact cannot be retrieved by digest, preserve that blocker; a new source build is a new candidate.

Verify all three namespaces: public, portfolio-staging and restricted. Require every version and delete marker, correct latest-state flags, content hashes, root identity, bucket/IAM policies, encryption/key versions, retention/holds and lifecycle state. Missing, changed or unexplained extra objects fail. Deleted or revoked content must remain unavailable. Authenticate private reads; test anonymous and cross-role denial; retain the app's inability to change bucket policy.

If a new software migration is proposed, use a second copy, preserving the original recovery copy and archive. No operation on the sole retained source should substitute for a copy rehearsal.

### D. Bind database and cross-store state

The earlier hosted read identified PostgreSQL 18.7. A whole-database logical export using a compatible authenticated client is a possible read of existing resources; it does not depend on paid Railway snapshots. Bind migration identities/checksums, schema, ownership/grants, sequences and complete financial/privacy/job state to the recovery set.

Do not tar a running PostgreSQL data directory. A logical dump alone does not provide PITR/WAL coverage or demonstrate the proposed 300-second RPO. Establish an application-write consistency boundary and reconcile deletion/revocation markers across database and object copies.

Full application recovery also needs independently denied SMTP/payment/refund egress and isolated webhook routing. Disabling background workers does not suppress immediate post-commit mail. Reconcile ambiguous provider outcomes before any replay. Full R36 proof additionally requires approved objectives, measured committed-write loss/RTO, functional customer/provider/admin journeys and exact artifact/configuration identities.

## 5. Source findings and implementation boundary

No new audit framework or validator was written. Preserve this evidence first; the coordinator can decide the smallest operational patch after restoring and inspecting the repository.

| Existing source finding                                                                        | Required next action                                                                                                                                              |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R20 `verifyRestore` compares latest live objects and does not fail `ok` for unexpected objects | Preserve its v1 semantics. R36's planned wrapper must verify historical versions, deletion/hold state and unexplained extras                                      |
| `infra/production/staging.cjs` always invokes `api-migrate`                                    | Apply the already written safe prose corrections from `r36/shared-change-requests/CR-001-integration.md`; do not advertise an unimplemented migration-free switch |
| Floating template build changed the artifact at unchanged source SHA                           | Any future operational release must verify final image identity and reject floating build inputs                                                                  |
| R36 runtime ownership/start gate is conditional                                                | Do not introduce alternate script paths to bypass G3 or claim backup execution from planning evidence                                                             |

Relevant canonical paths: `docs/production-readiness/r36/IMPLEMENTATION.md`, `OWNERSHIP.md`, `shared-change-requests/CR-001-integration.md`; `docs/production-readiness/ksa-launch/K09/ISSUE_TO_TEST_MATRIX.md`; `apps/api/src/infrastructure/storage/storage-inventory.ts`; `scripts/production/storage/storage-inventory.cjs`.

The prior source audit recorded 73 sprint entries, G3's seven NOT_RUN categories and R34–R38's 58 missing runtime paths. This reconstruction changes none of those statuses. The historical executor lacked Docker/Podman, Railway CLI, PostgreSQL clients, mc and image-registry inspection tools; tool availability has not been rechecked after the reset.

## 6. Closure limits

This packet restores the known artifact identities and bounded log evidence to a reviewable file. It does not prove registry retrieval, safe source-volume compatibility, backup completeness, restored service behaviour, vulnerability remediation or production acceptance.

Use [minio-recovery-inputs.example.json](minio-recovery-inputs.example.json) to record the missing concrete inputs. Its null/false fields intentionally retain the blocked execution state. Existing GitHub CI/merge progress must not be used to fill the missing storage evidence.

## Files

- [Historical provenance reconstruction](minio-provenance-2026-12-10.json)
- [Unresolved review inputs](minio-recovery-inputs.example.json)
- [Restoration and digest manifest](RESTORATION_MANIFEST.json)
