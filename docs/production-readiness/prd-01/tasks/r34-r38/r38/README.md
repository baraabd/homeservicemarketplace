# R38 executable preparation evidence — 2026-12-11

## Decision

**Source preparation implemented. Real release certification: NOT_RUN. Production:
NO_GO.** Canonical G3 remains `BLOCKED`; no gate, release registry, provider,
hosting resource or branch protection was changed by this task.

The current user instruction authorizes this preparation. It does not convert
historical R38 preflight records into a completed G4 join. This task record stays
under the unified PRD-01 authority; historical and canonical sprint records retain
their actual state.

## Implemented

The four declared R38 entry points now provide a complete bounded offline
component, with their four paired tests:

- Independent Ed25519 public-key trust, signature expiry and distinct owner
  approvals; actual artifact bytes, sizes and digests; exact accepted source,
  tree, image, schema, non-secret configuration, contract and target binding.
- The existing PR acceptance workflow policy, historical collector and validator
  are reused. The existing G3 adapter and required-evidence inventory remain the
  authority for prerequisite records.
- Protected merged source and a fresh current main-branch observation are
  required. Post-merge CI cannot be replaced by an old open-PR snapshot. Latest
  failed runs, changed inventories, reruns, skipped jobs/cases, missing reports,
  expired artifacts and unofficial CodeQL results fail closed.
- G3 and R34–R37 each require separately signed source-bound evidence. Scope
  decisions preserve R16 funding/payout and R18 decision holds; excluded
  capabilities must be observed disabled in the hosted report.
- Actual schema/configuration/contract and OCI manifest bytes are checked.
  Restore uses distinct resources and approved RPO/RTO. Rollback retains the
  forward schema and proves role sessions, private evidence, idempotency and
  financial history without old migrators or provider egress.
- Exclusive local publication rejects traversal, symlinks, existing destinations
  and partial inventories. Actual concurrent-process tests establish that only
  one publisher can claim a destination.
- Rollout preparation supports an explicitly approved single-replica or weighted
  topology, named migration operator and abort thresholds. It emits typed actions
  without a shell-command or deployment executor. All release decisions remain
  `NO_GO` and all live-money switches remain off.

The protocol, exact input requirements, command usage and limitations are in
`infra/production/release-certification/README.md`. The JSON schema and deliberately
unapproved rollout template accompany it. The new isolated workflow is
`.github/workflows/release-certification-controls.yml`.

## Verification performed locally

Runtime: pinned Node `24.21.0`, pnpm `10.32.1`.

Result: **82/82 tests passed**, with zero failures, skipped tests or TODO tests.
ESLint passed with zero warnings; Prettier, JSON parsing and workflow YAML parsing
passed. The workflow has read-only contents permission and no hosted service or
provider dependency. Remote GitHub CI remains to be run after publication.

```bash
node --test scripts/production/release-certification/*.test.cjs
```

The suite uses ephemeral synthetic keys and files, actual signature operations,
actual byte reads and hashing, actual CLI child processes and actual concurrent
publishers. It does not use a production key, provider credential, existing
database or hosted application. Test fixture outcomes are not financial,
recovery, hosted, UI or release acceptance evidence.

Root review reproduced a weaker trust-file branch-check policy and corrected it
before publication. Release verification now delegates full protection snapshots
to the shared production-governance validator. Regression coverage rejects a
reduced required-check inventory, wrong GitHub App publisher, missing conversation
resolution, retained stale approvals, stale captures and changed readbacks even
when the enclosing release-owner signature is valid.

## Still required before final acceptance

| Requirement                                                                   | Actual state                                                                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Canonical G3 with real Stripe sandbox and approved financial/refund policy    | `BLOCKED`; real acceptance remains separately required.                                               |
| Independently accepted R34–R37 on the exact candidate                         | `NOT_RUN` by this component.                                                                          |
| Approved trust-root provisioning and owner key distribution                   | Not configured by this source change.                                                                 |
| Current merged-source/protection collector and trusted signing integration    | The raw protection/merge proof contract is implemented; the live signing integration remains pending. |
| Complete attempt-specific case reports from every required CI job             | Contract is enforced; existing workflows are not silently claimed to emit it.                         |
| Real API/web alignment and hosted role/browser matrix                         | Not executed by this task. Screenshot signature checks do not prove UX quality.                       |
| Independent backup and actual restore against the retained data               | Not executed; no backup or existing-data compatibility claim.                                         |
| Approved rollout topology, thresholds, named operators and rollback rehearsal | Input contract and preparation implemented; actual approval/run still required.                       |
| Fresh authenticated remote recheck and target-specific release approval       | Always required, even when offline checks pass.                                                       |

The evidence collector's GitHub mode is explicitly an **unsigned historical PR
observation**. It delegates fixed-origin GET requests and complete pagination to
the existing collector; it cannot grant current release acceptance. Signed
archived Stripe receipts and builder manifests also do not replace live provider
verification or actual image execution.

This task makes a concrete, testable release-evidence component available without
misstating unperformed external acceptance as complete.

## Review correction: independent signer matching

PR #271 review reproduced rejection of valid two-key G3/R35/R37 evidence when a multi-role signer appeared before a specialist. The verifier now computes a complete distinct-key-to-role matching after authenticating every signature. Six regressions prove both signature orders work and a single dual-role key still cannot provide two independent approvals. The three positive permutations failed before the correction; the complete 82-case suite now passes. No required role, signature verification, trust rule or production gate was removed.
