# Security dependency and application-shell repair — 2026-12-02

Mode A: dependency security, compatibility, and the scoped bundle regression
in PR #249. No visual redesign, database migration, market-policy change, or
production deployment is part of this source change. The PR body identifies
the final hosted head and acceptance results.

## Observed failures and repair

The original exact-head CI run `46828768123` reported four moderate and 15 high
dependency findings; the production graph retained one high finding. R27 run
`46828768232` completed all three real-service measurement jobs and failed only
the shell budget: 189,721 Brotli bytes (185.274 KiB) against the original 185 KiB
ceiling. Its other 51 budget checks passed.

The lockfile now retains react-router 7.18.5 and the earlier cross-spawn,
engine.io and glob security repairs. Additional vulnerable resolution ranges
are replaced with ws 8.23.0 and minimatch 11.0.8. The unused optional Terser peer
is absent from the resolved graph; a 5.51.3 floor prevents future vulnerable
5.x resolutions.

Oxide 4.1.15 removes the tar-dependent fallback installer. This narrow upstream
patch replaces Oxide 4.1.12 while the Tailwind compiler and Vite plugin remain
at 4.1.12. The two Oxide releases have identical scanner TypeScript declarations,
and the native scanner was exercised. A proposed tar 8 override was rejected:
its extraction API is incompatible with the older installer's stream usage.
The final dependency graph contains no tar package and no such override.

The public application selector previously imported complete bilingual legal
documents only to render their link titles. `legal-navigation.copy.ts` now owns
the small shared title/route inventory. Full policy bodies stay with their lazy
legal and consent consumers. Approved text, version identifiers, page IDs,
routes and all ten translated document values are unchanged. Existing legal
fingerprints and route tests verify these contracts.

## Strict, immutable successor controls

This experiment uses the repository's existing dependency-control procedure.
Both controls install the exact same 25 registered dependency blobs as the
candidate while preserving their respective historical application runtimes.
Only `apps/web/package.json`, `package.json` and `pnpm-lock.yaml` differ from
each control's recorded parent.

| Control  | Commit                                     | Parent                                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `6c4fb08a59888cacfaba45884dd6f1d69db8ab11` | `21d79b4aa3eef60fe92dbba7b888f10153f35758` | `0003721de7873c1f24794da6dedaf0c39ddc57ba` |
| Repair   | `d9ecf798f0501abfabfd89cd9acb6b9a1957446a` | `c23f5c3319c2f30f7773bba8652ef1db6a3dd54a` | `21337263d4e3b9ce6369caef3e18070d54a12126` |

The repair control is integrated as an actual additional ancestor of the final
candidate, preserving the candidate's complete application tree. Both controls
also have reachable `perf/r27-security-*-20261202` refs; the workflow always
uses the immutable SHAs, never moving branch tips.

The original comparator, acceptance validator and dependency-control validator
are restored byte-for-byte from `develop` at `c23f5c3`. They require matching
lockfiles and full registered source identity. The earlier exceptional
unequal-lock Dependabot path is removed. No performance threshold, query gate,
browser matrix, test exclusion, or security-audit exception is introduced.

This is a new same-dependency experiment; it does not retroactively label the
old dependency versions' historical measurements comparable. The historical
record remains available in Git. These controls are measurement inputs, not
supported development checkouts: the harness uses explicit compiled API/Vite
entry points, as documented for the preceding local-startup controls.

Current lockfile SHA-256:
`ff5f8518fc31f4f2a4913007bfc2601b3042263fad96aaeb045197fc510b2598`.

## Executed local verification

Runtime: Node 24.21.0 and pnpm 10.32.1.

- Frozen dependency installation passed.
- Full and production repository audit commands reported zero findings at every
  severity, with the original fail-closed audit policy.
- Native Oxide scanning, literal minimatch escaping, and a real loopback
  WebSocket message/ping/pong/close exchange passed.
- The standard web build passed, including contracts and TypeScript.
- Four existing legal and routing test files passed all 18 tests.
- Full web lint completed with zero errors and 32 existing warnings.
- The pinned-runtime R27 control, comparator, provenance, workflow and browser
  installer regressions passed all 167 tests with no failures or skips.
- The actual R27 bundle harness passed all ten original bundle gates using
  `VITE_API_URL=http://127.0.0.1:4327`. Shell size was 185,609 Brotli bytes
  (181.259 KiB), below the unchanged 185 KiB ceiling.

The existing Vite chunk-size advisory and dependency peer warnings remain
visible. Local bundle checks do not replace the required exact-head hosted
database/query/browser measurements. Final CI, official CodeQL and R27 must
all pass before merge. Subsequent application PRs must integrate the accepted
base and retain the same registered dependency identity.

## Rollback

Revert the scoped application/dependency merge through a reviewed PR and
regenerate or restore matching immutable controls for that dependency graph.
Never relax the audit or performance gates to accept a rollback. No persistent
database or production setting was changed by this PR.
