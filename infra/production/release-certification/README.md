# R38 signed evidence validation and rollout preparation

Status: **SOURCE PREPARATION ONLY. Production decision: NO_GO.**

This component validates an offline evidence bundle, joins the financial,
recovery, hosted and release identities, and writes an operator review plan. It
does not deploy, migrate a database, move traffic, contact a payment provider,
change a GitHub rule, enable a held feature, or grant release acceptance.

The canonical G3 record remains
`docs/production-readiness/post-r18/gates/g3/SOURCE_MANIFEST.json`. The validator
reads that record through the existing `g3-record.mjs` adapter and its G2 and wave
validators. A signed report in an input directory cannot replace that authority.
Current G3 is `BLOCKED`; the final join reports that block even when all synthetic
test evidence is internally consistent. No existing gate or registry is changed
by these commands.

## Executable components

| File in `scripts/production/release-certification` | Behavior                                                                                                                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `validate-candidate.cjs`                           | Checks an independently supplied trust policy, exact candidate identity, detached Ed25519 signatures, expiry, declared artifact sizes and SHA-256 hashes against actual bytes.                         |
| `verify-final-join.cjs`                            | Checks protected merge, current branch observation, post-merge CI, image manifests, G3, R34–R37, R16/R18 scope, and rollback compatibility. Reads canonical gate records; never returns production GO. |
| `collect-evidence.cjs`                             | Copies verified in-memory bytes to a new exclusive output directory. Its optional GitHub mode delegates to the existing read-only PR collector and labels the result unsigned historical evidence.     |
| `prepare-rollout.cjs`                              | Writes typed, ordered operations for the approved topology and abort policy. It contains no executor or manifest command interpreter.                                                                  |

Runtime is the repository's pinned Node **24.21.0**. Validation and tests require
only Node built-ins. Production keys, tokens and artifact contents are never
included in a successful console summary. Errors print a bounded code rather
than an input document or request headers.

## Independent trust is mandatory

The release operator supplies a separately governed JSON file outside the bundle
directory. A trust file sent by the evidence author has no independent authority
merely because it resides in another directory. Provisioning it, verifying the
owners and distributing/revoking their public keys are operator responsibilities.
This implementation does not invent an organizational PKI or claim Sigstore/OIDC
verification that has not been configured.

The trust object has these exact top-level fields:

```text
schemaVersion, policyId, repository, identity, keys, maxAgeSeconds,
browserCases, gateCases, scope, rollout, requiredBranchChecks
```

`schemaVersion` is `1`, `policyId` is `hsm-r38-offline-v1`, and `repository` is
`baraabd/homeservicemarketplace`. Unknown policies and extra top-level fields fail.

`identity` has the same exact shape as `candidate.schema.json`. It independently
pins the full accepted commit/tree, the accepted G3 baseline commit/tree, API,
migrator, web and storage image digests, schema/configuration/contract SHA-256
digests, platform project and service IDs, and canonical HTTPS origins. Images
must use `@sha256:` references. A tag, partial SHA or target mismatch fails.
Configuration digests must cover a separately reviewed, non-secret configuration
manifest; do not package production credentials as evidence.

`keys` contains `{ id, publicKeyPem, roles, notBefore, notAfter }` objects.
Only Ed25519 public keys in SPKI PEM form are accepted. Key IDs and key material
must both be unique. An evidence signature must fall inside the key's validity
interval. `maxAgeSeconds` is an explicit integer from 60 through 1800; signatures
and current observations cannot silently extend it. `requiredBranchChecks` is a
unique independently approved list containing every check in the shared
`REQUIRED_CHECKS` production-governance policy. It may add requirements but
cannot weaken the repository policy.

Every evidence kind requires these trusted roles. Where two roles are required,
two separate public keys must sign; one key assigned both roles is insufficient.

| Evidence kind     | Required signing roles                     |
| ----------------- | ------------------------------------------ |
| `protected-merge` | `release-owner`                            |
| `ci`              | `ci-producer`                              |
| `build`           | `build-producer`                           |
| `G3`              | `finance-owner`, `product-owner`           |
| `R34`             | `reconciliation-owner`                     |
| `R35`             | `security-owner`, `finance-owner`          |
| `R36`             | `recovery-owner`                           |
| `R37`             | `hosted-acceptance-owner`, `product-owner` |
| `scope`           | `product-owner`                            |
| `rollback`        | `recovery-owner`                           |
| `operations`      | `operations-owner`                         |

`browserCases` is the independently approved exact matrix. Every item has
`id`, `role`, `locale`, `direction`, `engine`, `width`, `zoom`, and `keyboard`.
Roles are `admin`, `provider`, `customer`; both `ar`/RTL and `en`/LTR must occur for
each. Engines are Chromium, Firefox or WebKit, widths are 320–2560, zoom is 1 or 2,
and keyboard testing is mandatory. The owner chooses additional cross-browser and
viewport coverage before signing; this validator cannot infer that an arbitrary
six-row matrix provides sufficient UX coverage for the product.

`gateCases` declares the exact required case IDs for G3, R34, R35, R36 and R37.
G3 must retain the existing `wave-gate.mjs` required-evidence inventory. R36 must
include `REC-01` through `REC-14`. R34/R35/R37 case inventories require independent
approval and cannot be inferred from whatever successful cases a producer submits.

`scope` contains `enabledCapabilities` and `holdDecisions`. Each hold decision has
`id`, `capability`, `disposition` (`RESOLVED` or `EXCLUDED_DISABLED`), and the SHA-256
of its signed decision artifact. The existing R16 financial-policy and funding
authority holds and R18 decisions D2/D3/D8/D13/D19 are mandatory. Excluded
capabilities cannot also be enabled and must be observed disabled in R37. Live
money, provider payout and customer funds are unsupported by this policy version.
A future policy change requires an explicit reviewed implementation and acceptance.

`rollout` is a fully approved object with the fields shown inside
`rollout.template.json`. The template is intentionally unapproved and invalid as
an input until owners supply real values. The named release/migration operators,
recovery objectives, previous accepted release, topology, observation windows and
abort thresholds are part of the signed candidate binding.

## Candidate and evidence wire format

The bundle root contains `candidate.json`, `evidence/*.json` and
`artifacts/*`. The candidate format is described by `candidate.schema.json`; the
executable validator additionally performs semantic, signature and byte checks.

Candidate policy hashes cover the actual `.github/scripts/pr-acceptance.mjs`
bytes and the canonical JSON of the independently approved scope, rollout,
browser matrix and gate case inventory. Its `evidence` object references exactly
the eleven mandatory envelope paths and their actual SHA-256 hashes.

The `bindingSha256` is SHA-256 of canonical candidate JSON with the `evidence`
field omitted. This binds every signer to the same complete identity and policy
without introducing a circular envelope digest. Canonicalization recursively
sorts object keys and uses JavaScript JSON scalar encoding; array order is
significant. Producers must use the exported `canonical` function rather than
assuming pretty-printed JSON has the same signed bytes.

Each envelope has exactly:

```json
{
  "payloadType": "application/vnd.hsm.release-evidence.v1+json",
  "payload": "base64 of canonical payload bytes",
  "signatures": [{ "keyid": "approved-key-id", "sig": "base64 Ed25519 signature" }]
}
```

Signatures cover the DSSE pre-authentication encoding returned by the exported
`pae(payloadBytes)` function. The payload has exactly `schemaVersion`, `kind`,
`bindingSha256`, `issuedAt`, `expiresAt`, `artifacts` and `data`. Timestamps use UTC
ISO 8601. Signature lifetime cannot exceed the approved freshness interval.
Each artifact descriptor is `{ path, sha256, size, format }`, where format is
`json` or `binary`. All files are actually read and hashed. A checksum in an
untrusted JSON file, `verified: true`, or a plain `PASS` field is insufficient.

An artifact is at most 64 MiB, an envelope at most 2 MiB, and total verified bundle
bytes at most 256 MiB. Paths are relative, begin with `evidence/` or `artifacts/`,
and contain only bounded alphanumeric, dot, underscore and hyphen segments.
Absolute paths, traversal, backslashes, symlinked ancestors, symlink files,
hard-linked input files and changed file identities fail closed. Keep input and
output directories under an operator-controlled parent; this is not a sandbox
against another process with the same user's ability to rewrite arbitrary paths.

## Evidence joins

| Kind              | Required data and checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protected-merge` | `data.report` points to a signed GitHub observation with the raw protection snapshot containing repository, capture time, merged PR, commit/tree, main branch before/after, full protection readbacks and G3 ancestry. The merged commit must be the current protected `main` commit. A historical open PR is insufficient. No bypass actors, force pushes or deletion are allowed.                                                                                                                                                                                                                                                                               |
| `ci`              | `data` contains `snapshot`, `reports`, `archives`, `historicalPremerge`. The snapshot has complete before/after run inventories, attempt-specific jobs/artifacts and official CodeQL results. The existing `POLICY` supplies workflow/job/artifact names. Every job needs a source-bound case report. All jobs and cases must complete successfully without skips or retries; newest failures cannot hide behind an old success. Required downloaded archive bytes must match GitHub's artifact digest. Optional pre-merge evidence is evaluated by the existing `acceptanceProblems` and must match the merged PR; it never replaces current post-merge push CI. |
| `build`           | `data.images` contains an entry for API, migrator, web and storage with `manifest`, source/tree and `builderId`. Actual OCI/Docker manifest bytes must match the independently pinned image digest. `data.inputs` references the actual schema, non-secret configuration and contract manifest bytes matching the pinned SHA-256 values. The trusted build producer attests source identity.                                                                                                                                                                                                                                                                      |
| `G3`              | Exact signed case inventory plus sandbox PaymentIntent/refund/event receipts, approved financial-policy bytes and explicit full-refund subscription effect. Live receipts and partial refunds fail.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `R34`             | Exact cases, per-currency decimal minor-unit debit/credit equality using integer arithmetic, zero unresolved reconciliation cases and zero duplicate money effects.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `R35`             | Exact joint cases and zero open critical/high findings or unresolved technical blockers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `R36`             | Exact recovery cases; distinct source and recovery resources, matching restored content digest, measured RPO/RTO within approved limits, and zero real-provider egress.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `R37`             | Exact hosted cases, API/web source equality, configuration and target equality, disabled held capabilities, and the complete approved browser matrix with authenticated screenshot bytes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `scope`           | Exact owner-approved scope and actual decision artifact bytes for every retained R16/R18 hold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `rollback`        | Exact previous accepted release on the retained forward schema; successful customer/provider/admin sessions, private evidence, idempotent replay and financial history; zero old-migrator calls, lost financial rows, private-evidence exposure or provider egress.                                                                                                                                                                                                                                                                                                                                                                                               |
| `operations`      | Exact approved rollout object and a signed operations artifact. Single-replica topology cannot pretend to perform percentage routing. Weighted canary requires multiple replicas and an explicitly approved traffic controller.                                                                                                                                                                                                                                                                                                                                                                                                                                   |

All case reports include actual assertion/failure/skip/attempt counts and exact
source/tree identity. The runtime validates these signed producer reports; it
does not rerun their tests. Build validation checks manifest bytes, not image
layer execution. Screenshot validation checks owned bytes and PNG signature, not
visual quality. The finance check authenticates archived attestations, not a live
Stripe API response. These boundaries prevent an offline consistency check from
being reported as a hosted or provider acceptance run.

## Commands

Run from the repository root with independently prepared paths. None of these
examples supplies an approved candidate, key or financial decision.

```bash
node scripts/production/release-certification/validate-candidate.cjs \
  --root /operator/evidence/candidate --trust /operator/policy/trust.json

node scripts/production/release-certification/verify-final-join.cjs \
  --root /operator/evidence/candidate --trust /operator/policy/trust.json

node scripts/production/release-certification/collect-evidence.cjs \
  --root /operator/evidence/candidate --trust /operator/policy/trust.json \
  --output /operator/review/new-evidence-bundle

node scripts/production/release-certification/prepare-rollout.cjs \
  --root /operator/evidence/candidate --trust /operator/policy/trust.json \
  --output /operator/review/new-rollout-plan
```

`verify-final-join` exits nonzero while canonical prerequisites are blocked. A
successful collector or plan write means only that review files were published;
its assessment retains `NO_GO`. Even a future fully consistent offline join
retains `deploymentAuthorized: false` and requires a current authenticated remote
recheck. There is no `--execute`, gate override, caller-controlled current time,
or option to allow live money.

For a historical PR observation, supply a read-only GitHub token through the
existing `GITHUB_TOKEN` environment variable:

```bash
node scripts/production/release-certification/collect-evidence.cjs \
  --github-pr 123 --expected-head FULL_40_CHARACTER_HEAD_SHA \
  --output /operator/review/new-pr-observation
```

This mode reuses `.github/scripts/pr-acceptance.mjs` for fixed-origin GET requests,
pagination, current run selection and final rereads. It always publishes
`UNSIGNED_HISTORICAL_PREMERGE_OBSERVATION`, with a problem count, rather than a
release-acceptance claim. It does not download arbitrary artifact URLs or follow
redirects. A live merged-source/protection collector and approved signing
integration still need to provide the current signed raw GitHub proof for the
release workflow.

Branch protection uses the shared `production-governance.mjs` validator, not a
weaker release-specific policy. The signed `protected-merge` report includes
`protectionSnapshot` in the exact collector format: two matching branch reads
and two matching full classic-protection reads, collected within five minutes.
The before/after branches and capture timestamp must also match the merge
receipt. All thirteen source-required checks must be bound to their expected
GitHub App publishers, with administrator enforcement, stale-approval dismissal,
conversation resolution and explicit force-push/deletion prohibitions. An
independent trust file can add checks but cannot remove the source-required set.
No collection or validation operation applies or changes a GitHub rule.

## Publication and operational boundary

Outputs reserve a new directory exclusively, use private directory/file modes,
write an `INCOMPLETE` marker, fsync each file, and atomically publish a no-clobber
`PUBLICATION.json` inventory after all bytes are written. Readers reject partial
publication and verify inventory digests. Existing outputs are never overwritten
or automatically removed. An interrupted attempt remains for operator inspection.
Two simultaneous publishers cannot both claim the same destination. This is safe
local publication, not evidence of an off-site backup or filesystem crash recovery.

The prepared rollout always orders a new remote/protection check and independent
preservation/restore verification before write quiescence, one current migrator,
API/web deployment and role monitoring. Rollback retains the forward schema,
disallows the old migrator, and calls the named operator instead of automatically
replaying unknown external money operations.

Before final R38 acceptance, separately complete and prove the real G3 and
R34–R37 runs, approve the launch scope and financial policy, provision independent
keys, integrate current GitHub and hosted evidence producers, freeze the accepted
source/images/schema/configuration/contract, prove the actual recovery target,
and obtain current operator approval. None of those real executions is claimed
by this source-preparation PR.

## Verification

```bash
node --test scripts/production/release-certification/*.test.cjs
```

The tests generate temporary Ed25519 keys and clearly synthetic evidence. They
cover actual byte tampering, invalid signatures, missing signers, unknown policy,
source drift, stale evidence, newest-run failure, skipped jobs/cases, retries,
wrong GitHub digests, role/browser omissions, restore/rollback failures, unsafe
paths, partial publication and actual concurrent processes. The dedicated
`release-certification-controls.yml` workflow runs these source-control tests; it
does not perform or certify a production deployment.
