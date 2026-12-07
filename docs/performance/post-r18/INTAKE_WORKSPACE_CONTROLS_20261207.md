# Comparable controls for the intake catalog workspace dependency

The request-intake catalog is shared by application contracts and database
catalog initialization. `packages/database/package.json` therefore declares
`@homeservicemarketplace/contracts` as a workspace dependency and builds the
contracts package before database build/typecheck. The lockfile adds exactly
that workspace link; no registry dependency version or security override changes.

R27 correctly rejected the first intake candidate before measurements because
its lockfile no longer matched the registered controls. Updating only the digest
would leave the historical controls incomparable. This successor uses two new
immutable dependency-only controls and preserves every existing comparison,
measurement and budget requirement.

## Dependency identity and control source

The guarded inventory now contains 26 paths. It additionally covers
`packages/database/package.json`, so a future change to that workspace dependency
or its build lifecycle cannot silently escape identity validation. The selector's
exact inventory, parent, tree, digest, ancestry and dependency-only checks remain
in place. A real-Git regression verifies rejection of an unregistered database
manifest change.

The baseline is a child of the previous registered baseline
`0cad30a1f6c72e4b9957eee0c1c6ed9d84ead19d`. The repair control is a child of the
actual integrated develop base
`cf6bb83dbeef80ae4d20328a66b18fd2b851bc1a`. Each changes exactly these two files:

- `packages/database/package.json`
- `pnpm-lock.yaml`

| Control  | Commit                                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ |
| Baseline | `a58bbf884f60c448c4a48462cb952c38189486f5` | `769381f689af8849ddcb77c2a9da00035138a378` |
| Repair   | `583915607d52eacba36eb8a1ac446ed699d44a49` | `e36f75f521c8a6a26bdb239c030e10f4a3bf8408` |

The control branches are `control/r27-intake-20261207-baseline` and
`control/r27-intake-20261207-repair`. Workflow selection uses their immutable
commit SHAs, not moving branch names.

The immutable commit, parent, tree and all 26 dependency digests are recorded in
`r27-dependency-controls.json`. The workflow pins the new baseline commit; the
candidate includes the repair control in its ancestry while retaining its own
application tree. Earlier control records remain historical evidence in their
existing documents and Git history.

The historical baseline already contains the contracts workspace. Its database
catalog still uses the inherited local constants, so the new link does not load
the candidate's intake code into that runtime. Building contracts first is a
dependency preparation step applied identically to both controls and the
candidate. All application source, migrations and runtime behavior in each
control remain inherited unchanged from its recorded parent.

## Validation and release boundary

The selector and workflow regression suites pass 27 tests, including the added
workspace-manifest rejection. Separate detached worktrees of both published
controls pass a frozen offline install, Prisma generation with engine loading,
and the full API build under Node 24.21.0 and pnpm 10.32.1. Their tracked source
and lockfiles remain unchanged. Published parents, trees, exact changed-path
sets and all 26 dependency digests were independently verified locally.

The actual committed candidate must also pass the real-Git selector against
both published control objects before measurement.
Its hosted R27 run remains the authority for comparable three-source performance
results; earlier runs are not reused as measurements of this successor.

No comparator, sampling rule, query/bundle ceiling, browser matrix or required
workflow gate is relaxed. These controls do not authorize a merge, deployment,
production database operation or live AI activation.
