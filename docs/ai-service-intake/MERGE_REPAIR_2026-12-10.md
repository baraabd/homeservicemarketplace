# PR #261 — merge repair and validation, 10 December 2026

## Problem and source

The merge at `101fa590a13bf58afbdba077db61bbf740ca68f8` combined the intake
correction with develop `9f9ed0acb5374312d31fd8d889475e198b605b53`. Its manual
conflict resolution mixed two storage-root implementations and dropped part of
the portfolio availability contract. The current base was fully integrated;
the failures were in the merged source, not a missing rebase.

The original current-head CI reported 22 API and 2 Web TypeScript diagnostics.
Ten of eleven workflow families failed or were blocked downstream. The PR body
also still named `6ed2052...` as Final SHA. That is a separate metadata defect;
the old governance failure at that earlier SHA had already been superseded by
successful runs and must not be used as evidence against the new source.

Source references:

- [Broken merged source](https://github.com/baraabd/homeservicemarketplace/commit/101fa590a13bf58afbdba077db61bbf740ca68f8)
- [Original current-head CI](https://github.com/baraabd/homeservicemarketplace/actions/runs/47828093914)
- [Original current-head governance](https://github.com/baraabd/homeservicemarketplace/actions/runs/47828093836)

The final repaired commit and independently executed hosted checks are bound in
the live PR metadata. This report does not self-declare a future commit hash or
replace the repository acceptance collector.

## Repair

- Keep the base's workspace-root resolver, portable markers, unique legacy-root
  preservation, namespace checks and fail-closed ambiguous-root handling. Remove
  references to deleted resolver types and use the actual diagnosis object.
- Repair the orphaned root-test fragment without dropping its identity-preservation
  assertions. Restore a coherent R20 process fixture: the real compiled doctor
  runs from both directories in an isolated recognized workspace, and the
  cwd-default case runs outside that workspace.
- Combine the server's `media.available` hint with the newer preview retry,
  short-lived missing cache, MIME/size checks and private Blob cleanup. A missing
  hint prevents automatic fetches; an explicit retry can recover restored bytes.
  A retained retry counter is not permanent fetch permission after remount.
- Restore exclusive-descriptor upload writes and remove only incomplete bytes
  owned by that attempt. An `EEXIST` replay never deletes the existing object.
  Existing signature, MIME, length, path, namespace and sanitized-error checks remain.
- Update HTTP fault injection to the real exclusive-open boundary. Wrong-namespace
  and non-directory scenarios now replace only their disposable fixture root
  after a valid grant was issued, then assert the actual HTTP refusal/recovery.
- Restore missing English/Arabic recovery text and correct the runbook's root
  names and diagnostic fields to match the merged implementation.

The initial twelve-file merge repair changed no workflow, dependency, lockfile,
database schema, migration, feature flag, acceptance threshold or security policy.
The subsequent security-gate remediation below updates the affected Mongo
dependency graph, adds direct schema compatibility coverage and registers matching
immutable performance controls. Workflow changes are limited to that control pin
and its explanatory comment; no gate or threshold is relaxed.

## Local verification

Runtime: exact repository Node **24.21.0** and pnpm **10.32.1**, frozen install,
explicit Prisma generation, and rebuilt database/contracts. Disposable tests
do not use a hosted account or production data.

| Check                                          | Result and boundary                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Complete Web unit suite                        | **3,797 passed / 286 files**, zero failed or skipped                                                                                                          |
| Complete default API suite                     | **6,710 passed / 352 suites**, zero failed; **2,164 cases / 122 suites** remain under their existing real-service gates                                       |
| Focused storage and HTTP suite                 | **136 passed / 7 suites**; included in the API total above                                                                                                    |
| Focused portfolio/onboarding Web suite         | **99 passed / 4 files**; included in the Web total above                                                                                                      |
| Governance regression suite                    | **632 passed**, zero failed or skipped                                                                                                                        |
| API, Web and Web-E2E TypeScript                | Passed after generating the job-local Prisma client                                                                                                           |
| API and Web production builds                  | Passed; Web uses the explicit non-production test API origin `https://api.example.test`                                                                       |
| Actual compiled storage-doctor smoke           | **5 child processes passed**: configured and workspace root identities agree across launch directories; outside-workspace absence and path redaction verified |
| Changed-source ESLint, Prettier and whitespace | Passed                                                                                                                                                        |
| Local affected browser execution               | **Blocked**: official pinned Chromium download returns HTTP 403; 105 cases discovered, zero executed                                                          |

Commands follow the existing package and test boundaries:

```sh
pnpm install --frozen-lockfile
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/api build:deps
pnpm --filter @homeservicemarketplace/api exec tsc --noEmit
pnpm --filter @homeservicemarketplace/api exec nest build
pnpm --filter @homeservicemarketplace/api exec jest --maxWorkers=2
pnpm --filter @homeservicemarketplace/web exec tsc -b
pnpm --filter @homeservicemarketplace/web exec tsc -p tsconfig.e2e.json --noEmit
pnpm --filter @homeservicemarketplace/web exec vitest run --maxWorkers=2
VITE_API_URL=https://api.example.test pnpm --filter @homeservicemarketplace/web exec vite build --config vite.config.ts
node --test .github/scripts/*.test.mjs
```

The default API run used the same synthetic database/JWT validation inputs as
the existing CI lane. No real PostgreSQL, Redis, S3, ClamAV or external-provider
success is inferred from that lane. Counts overlap and are not additive.

Independent review examined the twelve manually conflict-resolved files and
the repair, including Blob/session cleanup, stale grants and storage ownership.
Its two HTTP fixture findings were repaired before the passing 136-case run.

## Additional dependency-gate remediation

Fresh GitHub CI on the first repair, `6294edca05413aaccf1fb76e8f01f172a6724360`,
cleared the API/Web compiler failures but found two production dependency
advisories through `mongoose@8.24.10 -> mongodb@6.20.0`:

- [GHSA-qmhq-mh7j-xr7c](https://github.com/mongodb/node-mongodb-native/security/advisories/GHSA-qmhq-mh7j-xr7c):
  critical SRV target validation issue; the advisory requires driver 7.8.0 or later.
- [GHSA-77w5-j825-v4qm](https://github.com/mongodb/node-mongodb-native/security/advisories/GHSA-77w5-j825-v4qm):
  high-severity experimental timeout connection-pool issue. A 6.22-only update
  would leave the critical advisory unresolved.

The existing zero-finding security gate correctly refused this source. The
[failing job](https://github.com/baraabd/homeservicemarketplace/actions/runs/48551160773/job/149171500354)
is retained as historical evidence. This finding does not establish that the
application was exploited or that either affected optional runtime path was enabled.

The coordinated manifest/lockfile repair upgrades Mongoose to **9.13.4**, with
its supported **MongoDB driver 7.9.1** resolution. It does not force driver 7
under Mongoose 8. The repository's exact Node 24.21.0 satisfies the new packages'
Node >=20.19.0 requirement. The declared Mongo capability remains optional and
disabled by default; its schemas, collections, configuration and readiness
semantics are unchanged. Unrelated Babel/testing-library resolution churn was
removed, then a frozen install succeeded.

Migration review found no use of removed pre-hook callbacks, pipeline updates,
removed driver options, direct BSON construction or other affected APIs in the
two-schema subsystem. A new real-ODM schema suite checks model compilation,
collection/index declarations, defaults, strict projection, ObjectId preservation
and invalid metadata/media. It creates no connection or database writes and does
not claim persistence or unique-index enforcement.

Primary compatibility references:
[Mongoose 9 migration guide](https://mongoosejs.com/docs/migrating_to_9.html),
[9.13.4 release](https://github.com/Automattic/mongoose/releases/tag/9.13.4),
and [published package declaration](https://github.com/Automattic/mongoose/blob/9.13.4/package.json).

The dependency follow-up passed a fresh frozen install, both unchanged full-tree
and production zero-finding audits (all five severity counts zero), API
typecheck/build, and **34 Mongo cases in three suites**. Its fresh full default
API run passed **6,727 cases in 353 suites**, with the same **2,164 cases / 122
suites** gated behind real services. The Mongo cases are included in that total.
The resulting final head must still rerun all required remote checks. Previous
successful checks on `6294edca` remain historical, rather than being attributed
to the newer source. The Web source and its dependency resolutions were unchanged
by this dependency follow-up.

### Comparable performance controls after the security update

R27 correctly rejected the changed dependency hashes before measurement.
[The Mongo security control record](../performance/post-r18/MONGO_SECURITY_CONTROLS_20261210.md)
documents two immutable dependency-only controls: the preceding historical
baseline and actual develop runtime now use the same patched dependencies.
Both separate worktrees passed frozen offline install, Prisma generation, API
build and typecheck. All 26 guarded digests match; the ordinary repair-control
merge preserves the candidate runtime. The control registry and workflow pin are
updated together, with selector logic and performance budgets unchanged. The final
source still requires a new complete three-source hosted R27 experiment.

## Required hosted acceptance and rollout boundary

Require the newest complete CI, native Linux/Windows, browser, security,
performance and governance runs for the repaired head, including the official
CodeQL result with zero annotations. A prior successful workflow, local browser
inventory, skipped real-service suite or pending run is not accepted evidence.

The intake release still requires its two additive migrations, then the matching
API before Web because the client discovers sessions through `/v1/auth/session`.
Keep the additive catalog and work-item data during recovery; do not reset data
or restore a writer that discards additional work items.

The broader PRD-01 audit separately found offline Railway environments and
unfulfilled hosted/financial/final-release evidence. This code repair does not
certify a production deployment, real OTP receipt, live AI quality, backup
restoration or complete marketplace operation on the hosted target.
