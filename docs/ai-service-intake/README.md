# Service request intake — three-sprint delivery

## Authority and scope

Mode C (Product Feature): add the approved service-description journey inside the
existing `JobWizardModal`, retaining media, location, scheduling, identity and
request-publication boundaries. Implementation was authorized on 6 December
2026; publication of the feature branch and a draft PR to `develop` was explicitly
authorized on 7 December 2026. Merge and production deployment are separate actions.

Original branch-start base: `209b7395cf3c8c3e58a68848580ffbb57957f3bb`.

## Sprint 1 — shared catalog and six deterministic templates

- One source for the existing six specialty slugs, groups and bilingual labels.
- Shared work types and wire contracts with stable question IDs and explicit unknown.
- Six templates: plumbing, electrical, AC, cleaning, carpentry and painting.
- Server-owned branching, validation, dependency invalidation, safety routing and
  quote-versus-inspection readiness. No technical diagnosis is asserted.
- Acceptance: every supported specialty/work-type path has a valid inspection
  completion; invalid combinations, hidden/obsolete answers and hazards are tested.

## Sprint 2 — persisted drafts, review and publication

- Authenticated owner-scoped drafts; revision-checked edits and explicit resumption.
- Explicit review of the current revision; a subsequent edit invalidates review.
- Publishing claims that revision and writes an immutable scope snapshot inside
  the existing request/event/outbox transaction.
- Existing media ownership, idempotency, location and scheduling rules remain in force.
- Normal wizard entry points expose guided intake for supported categories.
- Acceptance: real PostgreSQL persistence, IDOR rejection, stale revisions,
  transactional rollback, concurrent duplicate publication and browser journey.

## Sprint 3 — AI assistance and full journey acceptance

- OpenAI Responses API adapter using strict structured outputs, fixed provider URL,
  bounded time/output, redaction of obvious contact details, and no tools.
- Unverified answer proposals show a quote from the customer's description and
  require explicit confirmation. Quotes are evidence for review, not proof that
  a categorical interpretation is correct. Numeric proposals must match one
  explicit number literal or an approved Arabic/English number word in the quote.
- The model selects an allowed unresolved question ID. Only the server supplies
  its approved bilingual wording; model-authored paraphrases are rejected.
  Safety fields never accept AI assertions. The backend revalidates every
  accepted answer. Contact masking includes Arabic-Indic phone-number digits.
- Missing credentials, disabled AI, provider failures/refusal or invalid output
  continue through the guided path without losing answers or inventing AI success.
- Acceptance: adapter contract/negative tests, API concurrency/ownership tests,
  real browser publication, bilingual responsive/accessibility evidence, build and
  CI on the actual published head. A real paid-provider call requires deployment
  credentials and is recorded separately from transport-double tests.

## UX target and gap matrix

| Surface       | Baseline gap                        | Target                                            | Verification                     |
| ------------- | ----------------------------------- | ------------------------------------------------- | -------------------------------- |
| Service/brief | Free notes with no structured scope | Work type and server questions                    | Six-template tests + real wizard |
| Recovery      | No persisted structured draft       | Resume/discard with server acknowledgements       | Reload and owner isolation       |
| Publication   | No reviewed scope version           | Explicit review and immutable snapshot            | API race and database assertions |
| AI            | No provider integration             | Optional assistance, explicit suggestion approval | Adapter and browser/API tests    |
| Feedback      | Generic request success only        | Saved/conflict/AI fallback/review states          | Component and browser tests      |

Use the existing design tokens and i18n system. Verify 320, 390, 430, 768, 1024,
1440 CSS pixels in Arabic/RTL and English/LTR, keyboard use and 200% zoom-equivalent
reflow. State explicitly when CSS viewport reflow is measured rather than native
browser zoom. Language changes must preserve entered answers and saving state.

## Activation and rollback

Apply the additive Prisma migration before starting the new API. Guided intake is
reachable for the six configured specialty slugs; unsupported services retain the
existing request route. Database category IDs are resolved by slug.

AI uses server-only `REQUEST_INTAKE_AI_ENABLED` (default true), `OPENAI_API_KEY`,
`OPENAI_MODEL`, and `REQUEST_INTAKE_AI_TIMEOUT_MS` (default 8000, range 500–20000).
Both key and a compatible configured model are required for an actual provider
request. Configuration availability alone is not represented as an AI response.
No browser flag, local-storage switch, or frontend credential controls authority.

Set `REQUEST_INTAKE_AI_ENABLED=false` and restart the API to revert to guided intake.
To roll back application code, keep the additive tables and snapshots; do not drop
customer drafts or immutable published scopes. Old clients can still publish through
the established non-intake API contract during a rolling release. Safety routing is
enforced for intake-backed publication, not retroactively for every legacy client.

Provider credential setup must use the environment's secret manager. Do not put keys
in source, pull requests, browser variables or chat. Do not claim live AI acceptance
without an actual successful provider response from the deployed configuration.

## Privacy and operating limits

The provider receives the request description, relevant confirmed answers to active
nonsafety questions, and allowed question metadata. It receives no user/session IDs,
structured addresses, phone fields, images, or account history. Obvious phone/email/link
patterns in the description and free-text answers are redacted; arbitrary personal
details typed in prose cannot be guaranteed to be recognized by a regex. The UI
informs the customer before requesting assistance. No vendor raw responses or
customer descriptions are logged. `store:false` is not a promise of zero provider
retention; configure provider controls for the deployment.

This delivery covers text-based AI intake. Existing media upload remains available
for the professional; automatic image/audio diagnosis, the remaining specialty
families, provider bidding redesign, WhatsApp relaying and admin template editing
are separate extensions to the earlier blueprint.

## Source recovery and evidence

The previous execution environment disappeared before the originally local commits
could be published. The recorded unpublished hashes are not recoverable from GitHub.
This branch reconstructs the source from retained patches and the approved design;
its Git hashes and fresh verification are authoritative. Historical counts from the
previous environment are not acceptance evidence for these reconstructed files.

Commands, current results, runtime details and limits are recorded in `DELIVERY.md`.
Pending verification is not a passed gate. Remote CI must be checked on the actual
published head before any merge-readiness claim.
