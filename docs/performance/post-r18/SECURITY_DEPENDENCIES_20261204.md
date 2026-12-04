# Mongoose dependency controls for Redis startup repair — 2026-12-04

## Reason for the successor experiment

The Redis startup repair's CI audit found two advisories in the existing direct
API dependency, Mongoose 8.24.7: moderate
[GHSA-25v4-hrwm-qj9f](https://github.com/Automattic/mongoose/security/advisories/GHSA-25v4-hrwm-qj9f)
and high
[GHSA-xfcm-rmv3-crmq](https://github.com/Automattic/mongoose/security/advisories/GHSA-xfcm-rmv3-crmq).
The scoped update to 8.24.10 fixes both. Its dependency map and Node engine
requirement are unchanged. Only `apps/api/package.json` and the corresponding
Mongoose lockfile entries change.

R27 correctly refused candidate `d827c9b38b12f0afe3f179b485f91ff47303e01e`
before measurements because its API dependency digest no longer matched the
previous control record. This successor follows the existing immutable
same-dependency procedure; it does not treat earlier measurements with the old
dependency versions as comparable.

## Immutable controls and dependency identity

| Control  | Commit                                     | Parent                                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `a161e2532888bbd4c71de7d2bb54de391c70d7d0` | `6c4fb08a59888cacfaba45884dd6f1d69db8ab11` | `61bab6d382f5e9de569f100fb0e8e3c30227ceca` |
| Repair   | `fc04bc810f98393e5bd03d6ee4d510a46e5227a7` | `2929b2ef85304e5a15224b309b4593674301c784` | `4a5f58c77f678c78bd18aeacb168a5a4ca632ae7` |

Each control has exactly its recorded parent and changes only the API manifest
and lockfile. Every other application/runtime file is inherited unchanged from
that parent. All 25 registered dependency files, including installed vendored
fork sources, must match the candidate byte-for-byte. The digests were
recomputed from the dependency blobs in `d827c9b38b12f0afe3f179b485f91ff47303e01e`;
the other 23 digests are unchanged.

The controls are anchored by
`control/r27-mongoose-20261204-baseline` and
`control/r27-mongoose-20261204-repair`. The workflow uses the immutable commit
SHAs, not those branch tips. The candidate must include the repair control as
an actual additional ancestor while retaining its application tree. The
existing validator enforces that ancestry, the recorded trees and parents,
dependency identity, and the absence of runtime changes inside each control.

Current SHA-256 values:

- `apps/api/package.json`:
  `2de6f09f1c128707a20fd05d4e48c7ed5b857b531fd5d3be1b64ff6802539dc1`
- `pnpm-lock.yaml`:
  `5aaa0f487b3a374008504c71f0d3bb7be43d8a83b84ac815a5073cd529c801a9`

The dependency-control validator, acceptance validator, comparator, performance
thresholds, query gates, three-source measurement matrix, and browser matrix
are unchanged. The workflow edit only selects the new baseline and updates its
explanatory comment. The prior experiment remains documented in
`SECURITY_DEPENDENCIES_20261202.md` and in Git history.

## Verification and acceptance

Using Node 24.21.0 and pnpm 10.32.1, the full and production repository audit
commands reported zero findings at every severity, with zero muted advisories.
The existing security-policy tests passed 62/62, the Mongo suites passed 17/17,
API TypeScript checking passed, and the frozen offline install accepted the
lockfile without resolution changes.

The R27 dependency-control, workflow, acceptance, comparator, runtime,
provenance and browser-installer regressions passed 167/167 without skips.
Independent reads of the two fetched Git controls confirmed their recorded
trees, single parents, exact two-file diffs and all 25 dependency digests. A
workflow comparison confirmed that only its comment and baseline SHA changed.

An offline query-generation check on the actual installed Mongoose versions
confirmed both repairs: the internal top-level filter operator accepted by
8.24.7 is rejected by 8.24.10, and the sanitized exclusion projection now
includes the required `password: 0` exclusion. No application database was
used for that check.

Local checks do not replace exact-final-head hosted R27 measurements. The final
candidate must pass the unchanged full CI, official CodeQL and R27 gates before
merge. No production setting or persistent database was changed by these
dependency controls.

## Rollback

Use a reviewed revert and regenerate or restore immutable controls matching
the resulting dependency graph. Keep the existing audit and performance gates
mandatory.
