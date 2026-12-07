# AI service intake delivery — 7 December 2026

## Result and release boundary

The existing customer wizard now supports a canonical service/work-type catalog,
six adaptive templates, durable drafts, explicit review and atomic publication of
the approved scope. AI assistance uses the same server-owned policy and cannot
replace customer confirmation.

Branch: `feat/ai-service-intake-20261206`.
Original branch-start base: `209b7395cf3c8c3e58a68848580ffbb57957f3bb`.
Integrated current develop: `cf6bb83dbeef80ae4d20328a66b18fd2b851bc1a`.

The user explicitly authorized publishing the branch, creating a draft PR to
`develop`, and following CI. This is not authorization to merge the PR or deploy
production. The PR's current checks are the authoritative remote CI result; local
test results below are not represented as remote CI passes.

The earlier temporary execution environment disappeared before its local commits
were published. This source was reconstructed from retained patches and the
approved design, then freshly built and tested. Old unpublished hashes and old
test results are not evidence for the reconstructed branch. Authenticated GitHub
publication verifies every uploaded blob and complete tree against local Git.

The disposable runtime has no `OPENAI_API_KEY` or `OPENAI_MODEL`. Real customer
browser acceptance exercises the guided fallback. Provider transport tests use
controlled HTTP responses, and do not establish live model quality, latency,
cost, or account access. Live provider acceptance remains a release prerequisite.

## Three delivered increments

| Sprint | Delivered scope                                                                                                                                                                                                     | Acceptance                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1      | Canonical specialty identities and work types; six bilingual templates; branching, validation, dependency invalidation, inspection and danger routing                                                               | 59 domain tests; shared-contract and database builds                                                                          |
| 2      | Owner-scoped drafts; serial autosave; reload/resume/discard; exact-revision review; existing wizard integration; immutable publication snapshot in the request/event/outbox transaction                             | HTTP/PostgreSQL cases, existing request regressions, component and browser acceptance                                         |
| 3      | Responses API adapter; normalized answer context; explicit proposal approval; approved next-question selection; bounded structured output; rate limits and honest fallback; bilingual acceptance and CI integration | 52 adapter cases, 7 configuration cases, complete guided browser publication; live provider activation remains a prerequisite |

Sprint 2 contains a functional guided-only adapter so that its commit is usable
before Sprint 3 introduces the external provider. A separate integration commit
preserves the current develop support-service work before final acceptance.

## Customer behavior

1. Select the service through the existing home-screen entry point.
2. Select an allowed work type and describe the observed issue or desired work.
3. Start the guided form. The server supplies relevant questions and options.
4. Optionally request AI assistance. Relevant confirmed answers provide context.
   Proposed answers show a short source quote and require individual confirmation.
5. Answer the remaining questions. Explicit uncertainty remains valid and can
   route the request to inspection instead of requiring a guessed diagnosis.
6. Review the description at the top of the review card, then explicitly confirm
   its current revision. Any later edit invalidates that confirmation.
7. Complete the existing location, media and scheduling journey and publish.
   Repeated publication returns the same request instead of creating duplicates.

Templates: plumbing, electrical, AC repair, cleaning, carpentry and painting.
Work types: repair, installation, replacement, maintenance, cleaning, inspection
and project work; each template exposes only applicable types.

Question wording and options are approved bilingual catalog data. AI chooses the
next permitted question and proposes values with source quotes for explicit
customer confirmation. A matching quote does not prove that a categorical
interpretation is correct. Arbitrary model-authored questions, diagnoses,
technical tests and replacement-part prescriptions are not authoritative behavior.

## API and data boundaries

The private owner-scoped resource is `/v1/me/request-intakes`:

| Method | Suffix         | Purpose                                                    |
| ------ | -------------- | ---------------------------------------------------------- |
| GET    | `/templates`   | Current bilingual catalog for active supported specialties |
| GET    | resource root  | Latest 20 editable drafts belonging to the caller          |
| POST   | resource root  | Create a draft                                             |
| GET    | `/:id`         | Restore a draft or submitted session projection            |
| PATCH  | `/:id`         | Apply an `expectedRevision` update                         |
| POST   | `/:id/review`  | Confirm a publishable current revision                     |
| POST   | `/:id/assist`  | Obtain proposals without writing answers                   |
| POST   | `/:id/discard` | Explicitly discard the editable current revision           |

Mutations use the existing CSRF guard. Responses are private and non-cacheable.
Assistance uses the HTTP throttle and a Redis-backed per-user budget of eight
requests per minute and thirty per hour. Stale results are rejected after the
model returns as well as before the call.

The existing `POST /v1/me/requests` accepts `intakeId`, `intakeRevision` and
`intakeLocale`. Publication checks ownership, category, revision and review, claims
the draft, and writes the request, immutable snapshot, event and outbox atomically.
The published description comes from the confirmed server summary; unreviewed
description/custom-service fields cannot replace it. A supplied idempotency key
bound to a different draft is rejected, including during a published-draft replay.

Migration: `20261206194000_adaptive_request_intake`. It adds two tables and
constraints without rewriting existing request data. The snapshot trigger refuses
updates; normal owning retention/cascade deletion is preserved. The legacy creation
API remains valid for rolling releases and services without a template. Safety
routing is enforced for intake-backed publication, not retroactively for every
legacy API client.

## Fresh local verification

**271 focused tests passed**, with zero failures or skips in these executions.

| Check                                                      | Result                                           |
| ---------------------------------------------------------- | ------------------------------------------------ |
| Domain policy                                              | 59 passed                                        |
| AI adapter with controlled provider transport              | 52 passed                                        |
| Environment configuration                                  | 7 passed                                         |
| Existing request service/DTO regression suites             | 80 passed                                        |
| Draft/publication HTTP and isolated PostgreSQL integration | 12 passed                                        |
| Wizard and intake components                               | 58 passed                                        |
| Real customer browser journeys                             | 3 passed; 28.4 seconds                           |
| API, web and shared-package builds                         | Passed                                           |
| Application and E2E TypeScript                             | Passed                                           |
| Scoped ESLint, formatting and diff checks                  | Passed                                           |
| Remote CI                                                  | Track the PR checks on its actual published head |

The HTTP integration suite uses actual controllers, validation, CSRF, policy,
Prisma, migrations and transactions. Identity establishment and model/rate-storage
and unrelated media boundaries are fixture substitutes. The separate browser suite
uses real registration, Mailpit OTP, JWT cookies, CSRF, Redis and the compiled API
against PostgreSQL; no application API response is intercepted.

Browser cases cover English reload/resume and fallback, Arabic inspection and
publication, exact summary persistence, replay, two-tab stale revision recovery
and a danger hold. The matrix is 320, 390, 430, 768, 1024 and 1440 CSS pixels in
both languages, plus keyboard and scoped Axe checks. A 720×450 CSS viewport checks
reflow equivalent to 1440×900 at 200% zoom; native browser chrome zoom is not
automated. Review/error/safety visibility is asserted inside the viewport.

Static fonts/icons use repository-pinned assets. Trace/video collection is disabled
to keep session material out of browser evidence. Screenshots use synthetic data.

Runtime: Node 24.21.0, pnpm 10.32.1, PostgreSQL 16.16, Redis 7.4.7 and Mailpit
1.29.2; production builds run with disposable development configuration. The
initial 85 migrations applied to a fresh owned database, followed by develop's
support-service migration. All 86 current migration checksums match the database.
No deployed database was reset or altered.

The standard Playwright browser download was unavailable locally. The local run
uses integrity-verified `@sparticuz/chromium@152.0.0` (Chromium 152.0.7977.0) with
Playwright 1.62.1 and its standard launch defaults. CORS and TLS verification remain
enabled. CI retains its normal official Playwright Chromium installation; local
fallback execution is not presented as that separate CI browser result.

Existing non-failing warnings remain: Vite's large-chunk notice, deprecated
`ts-jest` isolatedModules configuration and the Leaflet Marker test stub's ref
warning. Global test/build policies were not weakened to conceal them.

### PR integration repairs

The first PR run exposed repository integration requirements beyond the focused
intake checks. The existing Arabic cross-application specialty test now supplies
explicit intake projections and completes review while preserving its specialty
identity assertions. Its mobile, tablet and desktop cases passed locally (3/3).

R27 now registers the database-to-contracts workspace dependency through two
immutable dependency-only controls. Its guarded inventory also includes the
database manifest; the comparator and performance budgets are unchanged. See
`docs/performance/post-r18/INTAKE_WORKSPACE_CONTROLS_20261207.md` for the exact
control ancestry and validation.

The secret scanner classified five source SHA-256 values as generic API keys.
Each value was verified against its original Git blob. The current manifest uses
separate path and digest fields; only those exact historical occurrences are
recorded in the existing audited historical baseline. No scanner rule or source
path is excluded.

The existing support browser gate reproduced a failure already present on develop:
a 44 CSS-pixel toast button was reported as 43.999998 pixels. Its assertion now
normalizes to 0.001 CSS pixels and retains the 44-pixel minimum and non-null bounds.
This changes test measurement precision, not the user interface or target size.

### Bundle acceptance and map regression checks

Hosted R27 measurements on `d33af306e71685ce2584d6fb506aff512fd38c42`
passed the three measurement lanes and comparison, then identified two bundle
ceiling failures. The follow-up changes use the same installed Leaflet 1.9.4 ESM
distribution with named imports, retain the original marker PNGs as separate
assets, and mark the pure specialty-array derivation so unused catalog work can
be removed from unrelated browser entry points.

| Brotli JavaScript measurement      |        Before | Optimized local build | Existing ceiling |
| ---------------------------------- | ------------: | --------------------: | ---------------: |
| Auth increment                     |  20,534 bytes |          20,293 bytes |     20,480 bytes |
| Job wizard increment               |  72,636 bytes |          66,390 bytes |     66,560 bytes |
| Shell                              | 189,005 bytes |         189,280 bytes |    189,440 bytes |
| Complete shell plus wizard closure | 261,641 bytes |         255,670 bytes |  Full accounting |

The measurement uses the hosted build flags, compression settings and lockfile.
Wizard CSS remains 5,723 Brotli bytes, and the wizard root still has no dynamic
imports. Its complete intake implementation remains counted. Budget and
measurement rules are unchanged; final hosted R27 must confirm the new head.

All 122 focused component cases passed after the change. Six production-preview
browser cases exercised intake/review/map/publication, saved-address markers at
device-pixel ratios 1 and 2, provider maps in both languages, and service-area
touch/keyboard/zoom interactions. The custom wizard requested no default-marker
PNGs; default address markers loaded their regular/retina/shadow assets and saved
changed coordinates. All emitted PNG bytes match the installed originals. These
checks use deterministic API and tile fixtures and are separate from real-service
publication acceptance. Application/E2E TypeScript, production build and scoped
formatting/lint passed, with one pre-existing LiveJobs effect warning.

The R07 and R18 real-service publication paths now complete and review the intake
before continuing their existing cross-role lifecycle checks. All nine cases
passed in 41.469 seconds with no retries, failures, skips or flaky outcomes. They
assert the published intake revision and the persisted approved description,
then retain provider eligibility, bidding, booking, messaging, completion,
review, fresh-login persistence and foreign-resource isolation checks.

This follow-up used the optimized production SPA with the compiled API, all 86
migrations, Redis, Mailpit and enabled outbox/mail workers. Application API
responses were not intercepted. An initial local attempt stopped at a blocked
external font; the successful rerun used the existing pinned font/icon assets
and UTC for both Node and PostgreSQL. The existing direct-HTTP legacy fixture
remains covered. See `evidence/lifecycle-acceptance.json` and
`evidence/bundle-acceptance.json`; current-head hosted checks remain authoritative.

### Reproducible focused commands

Use the repository's pinned package manager and configured disposable services.

```bash
pnpm --filter @homeservicemarketplace/api exec jest --runTestsByPath \
  src/modules/request-intake/intake-policy.spec.ts \
  src/modules/request-intake/request-intake-ai.service.spec.ts \
  src/config/request-intake-config.spec.ts \
  src/modules/requests/requests.service.spec.ts \
  src/modules/requests/requests.service.active-booking.spec.ts \
  src/modules/requests/dto/create-service-request.dto.spec.ts --maxWorkers=2

RUN_DB_INTEGRATION=1 pnpm --filter @homeservicemarketplace/api exec jest \
  --runTestsByPath test/integration/request-intake.integration.spec.ts --maxWorkers=2

pnpm --filter @homeservicemarketplace/web exec vitest run \
  src/app/features/request-intake/RequestIntakePanel.test.tsx \
  src/app/components/wizard/JobWizardModal.test.tsx

pnpm --filter @homeservicemarketplace/api build
pnpm --filter @homeservicemarketplace/web build
pnpm --filter @homeservicemarketplace/web typecheck:e2e
```

With `E2E_REAL_API`, `E2E_BASE_URL` and `E2E_MAILPIT` pointing to the disposable
running stack, no provider credentials configured, and the SPA built against
that API:

```bash
pnpm --filter @homeservicemarketplace/web exec playwright test \
  e2e/request-intake.real-api.spec.ts --project=chromium-desktop --workers=1 --retries=0
```

The browser gate and evidence upload are part of the existing `phase5-real-api`
CI job. The default mocked browser run excludes this real-stack spec. API
integration tests participate in the existing real-service integration job.

## Activation and rollback

Before a staged release, apply the additive migration using the existing release
procedure and build/deploy compatible API and web revisions. Check the existing
canonical service catalog; do not run destructive development seeds on customer data.

Configure these only in the API service's secret/configuration manager:

```dotenv
REQUEST_INTAKE_AI_ENABLED=true
OPENAI_API_KEY=<server-side secret>
OPENAI_MODEL=<approved model supporting Responses and strict structured output>
REQUEST_INTAKE_AI_TIMEOUT_MS=8000
```

No `VITE_` credential is needed. The timeout is validated between 500 and 20000
milliseconds. Guided completion remains available if AI is disabled, missing,
times out, refuses, or returns invalid data.

Live-provider acceptance still requires a successful `mode: "ai"` response,
customer confirmation of a proposal in Arabic and English, review, and publication
against the configured deployed runtime. A fixture or configuration-presence check
does not establish that evidence.

To disable AI, set `REQUEST_INTAKE_AI_ENABLED=false` and restart the API. Guided
intake remains available. When rolling application code back, preserve additive
draft/snapshot tables and customer data; no destructive down migration is needed.

## Privacy and explicit limits

Relevant confirmed answers and the description may contain user-entered prose.
Obvious emails, links and phone numbers, including Arabic-Indic digits, are masked
before the provider call. This does not detect every personal detail typed into
free text. Dedicated structured location, account IDs, session tokens, uploaded
media and account history are not sent. Raw customer/model text is not logged by
the adapter. `store:false` is a request setting, not a promise of zero retention.

This release covers text assistance for six specialties. Image/audio analysis,
remaining specialty families, WhatsApp relaying, provider quotation redesign,
template administration and live-model quality evaluation are not represented as
completed features.
