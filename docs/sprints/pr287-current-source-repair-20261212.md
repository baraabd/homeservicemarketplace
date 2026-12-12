# PR287: current-source integration and acceptance repair

## Source and scope

The repair integrates the completed `develop` merge
`4d28580f569722755d8ee036180dafa6d4bd146b` into PR287's original head
`fc1bcb74d7fec03ae0ae0e65b81778cf55a2d467`. It retains the adaptive intake,
request recovery, location, media diagnosis and restricted technical-console
features, together with all subsequently accepted provider and browser fixes.
The published head and fresh hosted check results are recorded in the PR body;
this document does not treat an older successful run as acceptance of a new tree.

## Confirmed failure causes

1. **Browser startup:** eager imports of the server CommonJS contracts barrel
   reintroduced a public-selector module-link error. Both original startup jobs
   recorded a missing runtime `TECHNICAL_APPLICATIONS` export. The API header,
   application classification, operation and onboarding-step boundaries now use
   type-only shared imports and exhaustive local constants. Own-key validation
   rejects inherited keys. The legacy-config negative control still demonstrates
   the original private-route failure while the public selector remains usable.
2. **Session fixture:** the real `JwtAuthGuard` gained a required Prisma dependency
   for fresh dual-role membership, but the isolated session HTTP fixture omitted
   it. All nine original cases failed before their assertions. The fixture now
   supplies a deny-by-default current-membership lookup without overriding the
   actual JWT guard. Three additional real JWT/HTTP cases prove technical-only
   confinement, same-token membership revocation, and fresh session discovery.
3. **Policy recovery fixture:** its owned HTTP/CORS server allowed only
   `X-Client-Kind`; the new diagnostic header prevented the browser from sending
   the subsequent policy GET. Its explicit allowlist now includes
   `X-HSM-Application`. The production API retains its existing approved-origin
   CORS policy. No browser security switch, wildcard header allowance, timeout or
   expectation was weakened.
4. **R35 source drift:** the original PR287 run passed all six API and 36 browser
   assertions but correctly failed its global gate on three active WebKit XHR
   faults. It predates the accepted document/read and reporter lifecycle fixes.
   Integration preserves those exact gates and the complete matrix. A fresh
   exact-source R35 result is required; passing local tests alone is insufficient.
5. **Governance metadata:** the original body omitted the dedicated `Tests`,
   `Browser evidence` and `Known limitations` fields and used decorated hashes
   where exact full hashes are required. The body is rebound to the actual
   published head with all fourteen required fields.

## Integration invariants

- GET requests retain their original identity and application before waiting for
  a document departure to resolve. Both identity and document gates are checked
  after each wait. Mutations, cookie snapshots, CSRF and one-time refresh retain
  their existing semantics. A new regression proves that navigation cannot
  relabel a queued seeker request as an administrator request.
- The reporter retains bounded queues, deduplication, early unload suspension,
  trusted-input rendering fences, generation checks, BFCache restoration,
  stale-completion protection, and identity/disposal cleanup.
- Incoming application and operation metadata remains bounded, redacted and
  diagnostic-only. It cannot grant permissions. Technical-only console access
  and fresh dual-role administrator checks remain enforced.
- Incident fingerprint locks, optimistic version checks, transactional
  notifications and the accepted bounded shutdown drain remain intact. Provider
  deferral still requires the existing ownership and server-failure proof.
- The existing additive migration
  `20261212090000_technical_incident_application` remains unchanged. This repair
  introduces no further schema migration or feature-flag activation.

## Local verification before publication

| Check                                            | Result                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Complete web unit/component suite                | 4,091 passed across 308 files; no failures or skipped cases                                                      |
| Document/read/reporter regressions               | Included in the complete web suite; all original lifecycle assertions retained                                   |
| Actual Chromium startup suite                    | 7/7 passed, including legacy-config control, all-app policy recovery, unavailable API and occupied port behavior |
| Real JWT/session fixture and related role guards | 25/25 passed across three suites; the session fixture itself passed 12/12                                        |
| Web and browser-harness TypeScript               | Passed                                                                                                           |
| API production build and Prisma generation       | Passed                                                                                                           |
| Existing R27 bundle limits                       | 10/10 passed: shell 184.7/185 KiB, auth 19.9/20 KiB, onboarding 69.3/75 KiB                                      |
| Changed-source lint and whitespace checks        | Passed                                                                                                           |

The local startup run uses the installed Chromium executable through a scratch
launcher configuration, retaining the tracked suite's cases, timeouts, retries
and assertions. The first local invocation lacked the pinned browser executable;
another direct executable invocation omitted the required package-manager script
environment. Those setup failures are not counted as passes. The reported complete
run uses the real `pnpm test:startup` command and passed after the concrete CORS
fixture correction. Hosted Ubuntu/Windows and three-engine journey acceptance
remain independently required on the published head.

Browser feature fixtures establish UI behavior and transport intent; they do not
establish live AI, GPS-provider or owner-machine storage acceptance. Service tests
must use disposable databases and never the owner's local data. No Vercel or
Railway deployment is requested or performed by this repair.

## Historical PR278

PR278's complete head `140788c10a7325a9599d7a9377bb4d211567d349` is already
an ancestor of `develop`, through the normal PR279 merge and subsequently PR286.
It has zero remaining unique commits. GitHub rejected retargeting its obsolete
test-branch base to `develop` with HTTP 422 because there are no new commits.
Its record is therefore closed as already integrated, with ancestry and current
R35 evidence documented in its body. No empty commit or older source replacement
is needed to make its changes part of `develop`.

## Rollback

Revert reviewed source through a subsequent PR while retaining additive database
history, incident occurrences and user media. Do not remove the occurrence column,
reset a database, suppress browser faults or remove current document/auth boundaries
to obtain a passing check. Merge only through the normal protected PR path after
fresh checks on the final head.
