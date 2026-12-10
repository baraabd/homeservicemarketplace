# R27 comparable controls for the Mongo security update

## Why the control inputs changed

PR #261 upgrades Mongoose 8.24.10 / MongoDB driver 6.20.0 to supported Mongoose
9.13.4 / driver 7.9.1. The unchanged security audit found GHSA-qmhq-mh7j-xr7c and
GHSA-77w5-j825-v4qm in the earlier dependency graph. Full-tree and production
dependency audits now report zero findings at every severity. The optional Mongo
capability and its runtime configuration remain.

R27 correctly rejected candidate `0e30b8baa5fea123e5e572984fc8fa6d8daeb605`
because the old registered manifest and lock digests no longer matched. Updating
only a digest would leave the measured runtimes incomparable. This successor
applies identical dependency bytes to both comparison controls, preserves the
historical baseline runtime and uses the actual integrated develop runtime as
the repair comparison.

## Immutable control identities

| Control                                          | Commit                                     | Tree                                       | Exact parent                               |
| ------------------------------------------------ | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Historical runtime with patched dependencies     | `707dcb4150828830a9bb6179a5d475423f15f279` | `aedb0b277b9f97b0547f54e6ece722a9e1672da3` | `a58bbf884f60c448c4a48462cb952c38189486f5` |
| Actual develop runtime with patched dependencies | `04b6ed9ecd3c611bec07746e0c0ed8a4d62bc76a` | `1f3ae15699731b2ea0fb370de734cb7f2f57f8f9` | `9f9ed0acb5374312d31fd8d889475e198b605b53` |

Both commits change exactly `apps/api/package.json` and `pnpm-lock.yaml`. Every
other blob, including application runtime, migrations, tests and workflows, is
inherited unchanged from its recorded parent. The historical control remains a
child of the previous baseline. The repair control uses today's actual develop
base; its runtime has not been replaced by the candidate.

The immutable objects are published under `control/r27-mongo-20261210-baseline`
and `control/r27-mongo-20261210-repair`. Workflow selection and validation use
commit identities, not moving branch names. The candidate includes the repair
control as an ordinary merge ancestor. That merge produced no index difference
before the new control record was added. The baseline object is reachable through
its control reference and is checked out explicitly.

## Identity, ancestry and comparison policy

All 26 guarded dependency paths in the candidate and both controls have identical
SHA-256 digests. The changed inputs are:

| Path                    | SHA-256                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `apps/api/package.json` | `5e0662ef08d25771f5c3578d220dcd88dcf24c535750ba5af6c1844617e2fe65` |
| `pnpm-lock.yaml`        | `36d9cd6ba4d2d00abdba58a8bfb52a467dd065ab8c60635ecfb9b6d379d3b13c` |

The complete inventory, immutable parent/tree/commit identities and experiment
name are in [r27-dependency-controls.json](r27-dependency-controls.json).
`priorBaseline` is the preceding baseline control `a58bbf88…`, and
`originalPrBase` is current develop `9f9ed0ac…`.

That base update is required: current develop's tree differs from the older
`cf6bb83d…` base. When dependencies differ, the unchanged selector requires the
proposed repair source to equal the registered base tree. It then verifies the
dependency-only repair control and its ancestry. Merely making the old repair
control a child of its former control would not establish this new-base boundary.

Only the workflow's immutable baseline pin and explanatory comment change. The
selector, exact inventory, parent/tree/ancestry validation, measurement harness,
sample counts, browser requirements and performance budgets are unchanged.
Earlier accepted measurements remain historical and are not relabelled as results
of these new dependency inputs.

## Verification and release boundary

Both published controls passed their own frozen offline install, Prisma
generation/native engine load, full API build including database/contracts, and
API typecheck under Node 24.21.0 / pnpm 10.32.1. Each detached worktree reused
1,085 packages without downloads, retained its exact head/tree and ended with no
tracked-file changes. No generated output was copied between worktrees. Their
exact two-file changed-path sets and all 26 digests were independently verified
from actual Git objects.

The committed candidate must also pass the unchanged real-Git selector using
these published identities and current develop, plus the existing selector and
workflow regressions. Hosted R27 remains responsible for the actual three-source
service/browser performance experiment and budget result on the final candidate.
No local service or performance result is inferred from control build success.

These control commits are measurement inputs. They are not product PRs to merge
into develop, production releases, new approvals, or permission to remove any
security or performance gate. Reverting the dependency upgrade requires a paired
control/workflow restoration, and reintroduces the known security findings.
