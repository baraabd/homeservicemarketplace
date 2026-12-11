# R35 joined lifecycle source preparation

Status: **IMPLEMENTED_SOURCE — NOT_ACCEPTED**. Date: 2026-12-11.

Active mode: **Integration and Bug-Fix Mode**. The follow-up closes the independently reproduced hosted cookie-namespace and source-CI provenance defects; it changes no product layout, financial policy, or production gate.

This task adds executable source and an isolated CI lane. It does not update the canonical G3 decision, declare R35 complete, grant production approval, execute a hosted mutation, or provide Stripe, WhatsApp, AI, SMTP, backup or rollback acceptance. The current G3/R35 operational gate remains authoritative.

## What the source proves when the new CI lane passes

The fixture composes the existing R24 real AppModule test boundary rather than creating another application stack. Each composition owns a newly created and migrated PostgreSQL database, its private storage and namespaced real Redis counters. It uses actual ClamAV and the registered money, receipt, activation, policy, refund and outbox implementations. No money port is replaced.

Initial operator identities and narrowly scoped permissions are synthetic fixture prerequisites. Three new marketplace providers and one seeker register through the public HTTP registration/OTP endpoints. Four registrations stay within the unchanged five-per-hour IP ceiling. All browser identities sign in through the real password and OTP UI. Generated OTP delivery is observed in the existing test-mail adapter and recorded only in private mode-0600 files. This is explicitly **test-mail evidence**, not SMTP or WhatsApp evidence.

No approved application, work-access grant, booking, review, scan verdict, payment confirmation, subscription period, ledger posting or refund result is seeded. The joined marketplace case performs the following:

1. An unapproved provider is initially denied bidding. Published onboarding endpoints complete and submit the application.
2. An independently authenticated administrator approves that provider's category application. The provider uploads valid identity bytes through the real preparation, upload and finalization endpoints; the real scanner worker must make them readable.
3. The administrator opens those actual private bytes in the UI and approves the exact submitted application. Fresh server reads must show the accepted application, verified case and active work-access grant.
4. The seeker creates a request through the real intake UI. The approved provider sees the same request and bids through the UI. The seeker accepts that bid and a duplicate acceptance is rejected.
5. The same booking is read by both roles. Both users exchange real messages, and the message stream is re-read from persistence.
6. The provider starts and completes the booking through the UI. The seeker reviews it, reloads it and observes the persisted review and reputation count. A foreign authenticated actor is denied the request, booking, messages and private identity evidence.

The fixture's final counts require exactly three accepted applications, three completed bookings, three reviews, three conversations and six messages across the three engine projects. A passing browser assertion over stale or seeded approvals cannot satisfy these counts.

## Financial boundaries and actual consequences

The six API cases exercise real manual receipt upload, actual ClamAV scanning, independent settlement and receipt review, authoritative collection confirmation, subscription activation, original-reviewer separation, ownership, private receipt reads and permission revocation on already authenticated sessions.

Two complete refund paths run under explicit synthetic XTS policies: `SUSPEND_SUBSCRIPTION` and `CANCEL_SUBSCRIPTION`. They check the single compensating ledger posting, real subscription consequence, blocked subsequent entitlement consumption, outbox handling and planned duplicate delivery. Test-attempt retries remain zero; deliberately repeated idempotency commands are separate assertions.

The browser suite logs into independent payer, reviewer and settlement/refund-recorder contexts. Before any refund mutation it reads the actual manual payment and requires `SANDBOX`, `CASH_OFFICE` and the bound XTS amount. It then invokes the guarded HTTP refund operations and verifies the resulting subscription screen after a reload and the administrator's persisted financial record.

The current manual refund operations have no product button. This test exercises those existing HTTP operations through genuinely UI-authenticated sessions and verifies their UI consequences. It does not invent a refund screen or imply that a commercial manual-refund UI has been accepted. The existing Stripe surface, genuine external Stripe sandbox proof, commercial financial policy and launch-scope decisions retain their separate G3 acceptance requirements.

## Browser and accessibility inventory

| Group                 | Cases per engine | Required observation                                                                                 |
| --------------------- | ---------------: | ---------------------------------------------------------------------------------------------------- |
| Joined marketplace    |                1 | Actual admin approval, request, bid, booking, chat, completion, review and foreign-owner refusal     |
| Admin finance         |                1 | Actual ledger-derived UI, provider history, independent operator visibility and ownership boundaries |
| Refund consequences   |                2 | Suspension and cancellation after terminal server confirmation                                       |
| Accessibility/locales |                8 | EN and AR at 320, 390, 768 and 1440 pixels; admin, provider and customer screens                     |
| Total                 |           **12** | **Chromium + Firefox + WebKit = 36 mandatory browser cases**                                         |

The accessibility cases exercise actual engines, language/direction, reduced motion, automated WCAG 2.2 AA checks, visible keyboard focus and 200% root text resizing. The latter is explicitly text resizing, not a claim about native browser or operating-system zoom. Automated checks and these interactions do not constitute a complete manual WCAG conformance audit or an undefined “UX/UI 2027” certification. Relevant standards and execution references are [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and [Playwright projects](https://playwright.dev/docs/test-projects).

The new files use no `page.route`, fabricated provider response, cookie injection, fake OTP, direct approval SQL, direct financial terminal-state write or fake clean verdict. Existing HTTP setup helpers are reused behind a forwarding transport guard that rejects unapproved origins and redirects without substituting responses. Real browser contexts remain independent and are closed even after a failed login.

## Executable evidence controls

`run.cjs --ci` requires a clean committed source, pinned Node 24.21.0/pnpm 10.32.1, explicit test flags, the disposable loopback administration database `/r35_ci_admin`, real loopback Redis and ClamAV, and a checkout without active environment files. It builds and typechecks the source, runs exactly the six API integration cases, starts the existing real fixture, builds the browser for that exact API origin and runs all 36 browser cases.

The launcher compares the API's actual source identity and PostgreSQL/Redis readiness; hashes the built and served entry, JavaScript and CSS; confirms the compiled intended API origin; repeats those observations after execution; and checks source, migration, contract and lockfile fingerprints before and after the run. The dedicated verifier rejects missing/renamed/duplicated cases, missing engines, unexpected pass/fail declarations, skipped/todo/flaky/retried cases, fake totals, incomplete persisted outcomes, mismatched source/assets, incomplete cleanup and raw authentication fields in public evidence.

Raw logs, browser reports, credentials and delivered OTPs stay outside the published output. CI removes its owned processes, databases and private files. Only `summary.json` is uploaded, with fixed-schema source identities, counts and outcomes. Partial/failed runs retain observed, skipped, retry and not-run counts without manufacturing success. A summary is a claim about source execution. The standalone verifier checks its structure and internal consistency and returns `authentication: NOT_EVALUATED_OFFLINE`; it does not authenticate GitHub, an operator signature or a hosted acceptance by itself.

## Hosted execution remains gated

`--apply` invokes `.github/scripts/g3-record.mjs --ready R35` before reading hosted credentials. It additionally requires an independently trusted Ed25519 public key and fingerprint, a signed exact target/source/credential/artifact manifest, a one-hour maximum approval lifetime, a unique consumed nonce in its signed persistent private-input directory, independently provisioned synthetic accounts, actual approved mail delivery, HTTPS API/web origins, an exact signed session-cookie prefix, and independently authenticated source-CI evidence of the identical commit/tree. Approval expiration stops the owned browser process. There is no bypass or retry flag.

The signed manifest authorizes only an isolated hosted synthetic lifecycle using XTS manual sandbox fixtures. It does not approve payments or provider configuration. Genuine G3 evidence must already exist separately. The source-CI test-mail fixture is never bootstrapped against a hosted target. Hosted identity/build corroboration and the accepted release package remain the responsibilities of R37/R38 and the canonical release gates.

Example CLI shape, with independently prepared real inputs:

```sh
node scripts/production/cross-role-certification/run.cjs --apply \
  --manifest /approved/r35-target.json \
  --approval /approved/r35-approval.json \
  --authority-key /trusted/r35-authority.pem \
  --authority-fingerprint <independently-trusted-sha256> \
  --private-dir /private/r35 \
  --api-origin https://approved-api.example.invalid \
  --web-origin https://approved-web.example.invalid \
  --api-evidence /accepted-source-ci/summary.json \
  --ci-archive /accepted-source-ci/original-github-artifact.zip \
  --output /new-evidence/r35-hosted
```

This command is not currently authorized to run: canonical G3/R35 readiness and genuine target-specific operational inputs remain outstanding. Source preparation does not change those records.

### Exact session environment

`authCookiePrefix` is mandatory in both the signed manifest and its byte-bound private `credentials.json`. The launcher supplies that exact value as `E2E_AUTH_COOKIE_PREFIX` to the dedicated browser process. The dedicated configuration refuses a missing or malformed prefix. Browser requests, the shared real-API cookie jar and binary evidence uploads all derive the CSRF name through the existing product cookie-name validator. They never fall back to a different environment's cookie. Existing real-API suites retain their default `hsm` namespace when no R35 hosted scope is active; R35 CI explicitly supplies `hsm`. The isolated CI web build explicitly uses the matching `VITE_AUTH_COOKIE_PREFIX`.

### Authenticate the actual source-CI bytes

The approval manifest must contain this `sourceCi` descriptor:

| Field                 | Required value or meaning                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------- |
| `mode`                | `PROTECTED_MERGE_PUSH`; the only supported accepted-source mode                           |
| `branch`              | `main` or `develop`; GitHub must currently report it protected at the exact checkout HEAD |
| `pullRequestNumber`   | An actual closed, merged PR whose merge SHA is that same current protected head           |
| `runId`, `runAttempt` | The latest R35 workflow run on this source and its exact latest attempt                   |
| `artifactId`          | The retained `r35-joined-lifecycle-summary` artifact from that run                        |
| `summarySha256`       | SHA256 of the exact consumed `summary.json` bytes                                         |
| `archiveSha256`       | SHA256 of the original GitHub artifact ZIP bytes, not a re-created archive                |

`source-ci.cjs` obtains the fixed repository and pagination implementation from `.github/scripts/pr-acceptance.mjs`. It deliberately does not call that module's open-PR acceptance validator for a merged source. It performs only bounded, authenticated GETs to `https://api.github.com/repos/baraabd/homeservicemarketplace/`; neither a manifest nor an API-returned URL selects a transport destination. Redirects are refused. `R35_GITHUB_READ_TOKEN` must be provisioned privately with repository read permissions for Actions, Checks, Contents and Pull requests. It is never written to evidence or forwarded to browser, build or archive-reader subprocesses.

Live GitHub reads must independently corroborate the protected branch head, actual merged PR, commit tree, active R35 workflow, latest successful **push** run and attempt, all three exact jobs and their successful steps, and each job's official GitHub Actions check publisher. The latest run is selected before checking its result, so an older success cannot hide a failed or pending newer run. Missing jobs, partial pagination, skipped execution, unsupported workflow events, wrong publisher or changed final metadata block execution.

The original archive must match both the signed digest and GitHub's retained artifact digest, repository, run, source, size and lifetime. A fixed Python 3 isolated standard-library reader checks ZIP/ZIP64 structure, a single bounded regular `summary.json` member and its CRC, without filesystem extraction. The member must equal the exact consumed summary bytes, whose complete case inventory, source fingerprints and execution times are then checked. Duplicate members, traversal names, links, extra files, corrupt archives, stale artifacts and re-packed or substituted summaries are rejected. GitHub metadata is read again before acceptance to detect branch, run-attempt or artifact changes.

These checks follow GitHub's [artifact REST metadata](https://docs.github.com/en/rest/actions/artifacts) and [workflow-job metadata](https://docs.github.com/en/rest/actions/workflow-jobs), and Python's [ZIP64-capable standard library](https://docs.python.org/3/library/zipfile.html). They authenticate this R35 source-CI prerequisite only. Current `protected: true` is not a replacement for the separate main-protection policy review, common release checks, or G3/R37/R38 approvals. Open-PR snapshots, direct/unmerged pushes, dispatch runs, moved branch heads and deleted/expired artifacts are unsupported and remain blocked. Preserve the original archive before its 14-day retention expires; a summary alone cannot restore the prerequisite.

The local tests exercise fake GitHub protocol responses explicitly labelled as unit fixtures; they are not live GitHub or hosted acceptance. An actually signed unit manifest around a fabricated, internally consistent PASS is rejected when the independent artifact digest disagrees. No read token, genuine approval or hosted accounts were used for this local test.

## CI and verified candidate images

Workflow: `.github/workflows/joined-lifecycle-certification.yml`.

- `R35 evidence controls (ubuntu-latest)` and `R35 evidence controls (windows-latest)` run the Node/Python standard-library evidence, authority, archive and GitHub-provenance boundary tests. Python 3.13 is installed through the official `actions/setup-python@v6` action; no dependency package is needed by these jobs.
- `R35 real API and Chromium Firefox WebKit` allocates an isolated non-superuser database owner, starts the pinned services, runs the actual TypeScript cookie-transport regressions after the frozen dependency install, installs all three locked engines and executes the full source proof.
- The workflow uses fixed disposable service ports and contains no unavailable job-context expressions in job-level environment declarations. Actionlint validates its workflow expressions in addition to YAML parsing.

The following immutable references are **CI candidates**, not changes to hosted storage or database services:

| Service    | Immutable candidate                                                                                 | Primary verification                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL | `postgres:16.16-alpine3.24@sha256:ac201f17237b0d5ef84ca3c8e6a3cc4923d97d11b22a91806f202b2b567291d1` | Official Docker Hub tag metadata, verified 2026-12-11 by integration owner                                                                                         |
| Redis      | `redis:7.4.12-alpine3.22@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe`   | [Official tag metadata](https://hub.docker.com/v2/repositories/library/redis/tags/7.4.12-alpine3.22), verified 2026-12-11                                          |
| ClamAV     | `clamav/clamav:stable@sha256:cc5dfc094ba3afcec914ce00a860e9263d24ac6625131fc69c943cdd2bae5f56`      | [Publisher tag metadata](https://hub.docker.com/v2/repositories/clamav/clamav/tags/stable), verified 2026-12-11; registry reported active, last updated 2026-11-30 |

The generic Playwright configuration excludes this dedicated credential-requiring directory; the dedicated configuration still discovers all 36 cases. No existing workflow, environment inventory, shared email-auth authority, gate registry or source manifest is changed by this task. The integration owner registers the new workflow in the shared CI inventory before publication.

## Local verification and remaining acceptance

The companion `local-validation.json` records actual local checks. This host has no Docker/PostgreSQL/ClamAV services, so local unit, static and inventory results must not be presented as a successful real-service run. The workflow must pass on the final PR/merge source before integration. Actual hosted R35 acceptance remains **NOT_RUN**, and production acceptance remains **BLOCKED** pending the canonical dependency gates, provider/operator decisions and actual release evidence.

## CI and security corrections

The fixture accepts only the exact `connection_limit=5` and `pool_timeout=20`
parameters installed by the shared Jest setup; the launcher continues to reject
all query overrides. The Windows nonce regression uses the same canonical-path
API as the nonce consumer, with concurrent single-use coverage.

Private input reads use a single opened descriptor, a bounded buffer and
post-read mutation checks. Hosted operators must independently supply
`--api-origin` and `--web-origin`; both must exactly match the signed authority.
Runtime requests discover script and stylesheet paths from served public
artifacts, while signed file paths and digests are compared locally. Unreferenced
manifest entries, unknown assets and cross-origin references fail acceptance.
Source CI similarly discovers commit/PR/run identities through authenticated
GitHub reads before comparing the signed values. These changes do not authorize
hosted execution or claim actual provider/production acceptance.

Real isolated execution also exposed a registration mailbox race: the accepted
202 response precedes after-commit delivery. The browser fixture now observes
that one real message within a ten-second bound without resending or repeating
registration. The direct full fixture failed before this change and then
completed four real registrations and six real purchases after it. Six API
integration cases also passed with zero skips on isolated PostgreSQL 16.16,
Redis 7.0.15 and ClamAV 1.4.6 using a deterministic EICAR fixture database. This
local verification does not replace the pinned hosted CI matrix or the 36
browser cases, whose engine downloads are unavailable in this executor.
