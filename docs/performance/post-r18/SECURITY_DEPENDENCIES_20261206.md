# Dependency controls for provider work-area review — 2026-12-06

## Reason for the successor experiment

PR #254's security gate identified two advisories in the existing lockfile:
`engine.io` 6.6.12 ([GHSA-c8pq-854x-25q2](https://github.com/advisories/GHSA-c8pq-854x-25q2))
and `minimatch` 11.0.8 ([GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w)).
The compatible patch updates resolve them to 6.6.13 and 11.0.10, respectively.
Only the existing overrides in `package.json` and their lockfile resolutions
change. No other dependency version, audit exemption or runtime policy changes.

The unchanged R27 validator correctly refused candidate
`487e4489aa8819d7bdf22c0d97c2cd61bf7d6547` before performance measurements:
the patched dependency blobs differed from the registered controls. This
successor applies those same two patched blobs to the immutable controls.
Earlier measurements with the old dependencies are not reused as comparable.

## Immutable controls and dependency identity

| Control  | Commit                                     | Parent                                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `2e75cdc4026ff4e9188928fbfe54dbc091acd48f` | `a161e2532888bbd4c71de7d2bb54de391c70d7d0` | `efa9e50f3182d8793449a8e01831862bf722c909` |
| Repair   | `d71d82169089fcb461f19df2d260bd7ecd5fb4ee` | `c8bed043550c7ab5dc9912c6f1c6e004551ec5a7` | `0038f2933b858bbea195ccee7c5db1110e7688cf` |

Each control has exactly its recorded single parent and changes only the root
manifest and lockfile. Every application/runtime file is inherited unchanged
from that parent. All 25 registered install-relevant dependency files, including
the installed vendored fork sources, match the candidate byte-for-byte; only
the two digests below change from the previous registration.

- `package.json`: `4b9acf3569069bfd92f76c200200b3ecbab0921684d6b108f03ca3111b6e37ac`
- `pnpm-lock.yaml`: `01806d2d4694772f19f4094e9197676e1051f5d5b6ed2de04ae6c847296dbbee`

The baseline preserves the prior accepted control's runtime. The repair control
preserves this PR's actual `develop` base, recorded as `originalPrBase` so the
validator can verify the exact source tree before selecting patched dependencies.
Both control trees were computed independently before publication and matched
the trees created on GitHub.

The objects are anchored by `control/r27-work-area-20261206-baseline` and
`control/r27-work-area-20261206-repair`. The workflow uses their immutable commit
SHAs, not branch tips. The candidate includes the repair control as an additional
ancestor while retaining its reviewed application tree. The existing selector
continues enforcing exact parents, trees, all dependency digests, ancestry and
dependency-only control diffs.

The workflow edit changes only the baseline SHA and its explanatory comment.
The dependency selector, acceptance/comparison algorithms, performance budgets,
query gates, three-source measurements and browser matrix remain unchanged.
The prior experiment remains documented in `SECURITY_DEPENDENCIES_20261204.md`.

## Verification

The frozen install and both dependency audits passed using Node 24.21.0 and
pnpm 10.32.1. Full and production audits report zero findings across 1,238 and
555 dependencies. Existing security-policy tests passed 62/62; API realtime
tests passed 130/130; web realtime tests passed 162/162. Local Socket.IO polling
and WebSocket connections, acknowledgments and payload-limit rejection passed
with the patched transport. The final web unit suite passed 3,595 tests.
The unchanged R27 control/workflow/acceptance/comparator/runtime/provenance and
browser-installer regression set passed 167/167 with zero skipped tests after
the successor registration was updated.

The control registration must additionally pass the unchanged real-Git selector
against the committed candidate and both fetched control objects. Final-head
hosted R27 measurements and the full CI/CodeQL gates remain required for merge.
No production setting or persistent database is changed by these controls.

## Rollback

Use a reviewed revert and regenerate or restore immutable controls matching
the resulting dependency graph. Keep audit and performance gates mandatory.
