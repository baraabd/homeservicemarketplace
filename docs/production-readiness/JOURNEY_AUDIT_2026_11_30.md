# Customer, provider and admin journey verification — 2026-11-30

## Evidence boundary

The owner confirmed receipt of the production WhatsApp registration message before
this audit. That confirms receipt, not completion of every authenticated task.
This audit starts from production/main `c6353104258f575f5c758ea7d7ec689789fe8c63`.
Changes below require new source-bound CI evidence. A passing old run is not
acceptance of this patch, and a disposable fixture is not a production account.

## Defects corrected

| Journey                                              | Confirmed defect                                                                                | Correction and regression evidence                                                                                                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer creates a job from the generic/search entry | No category was selected, leaving a request outside the provider category feed                  | Explicit active leaf selection, retained search text, blocked empty/error catalog with retry; the existing seven-case R18 real browser journey now uses this entry                |
| Customer finds older work                            | Requests, bookings and Completed Posts ignored the cursor after fifty rows                      | Bounded pages, deduplication, retry, cancellation, first-new-row focus, truthful partial counts; 55-row real API/database/browser acceptance in English and Arabic                |
| Provider finds work                                  | Available jobs stopped after twenty rows                                                        | Follow the opaque K05 scan cursor, including short/empty intermediate pages; the real R17-E browser follows 22 requests and bids on an older request                              |
| Provider reviews booking value                       | Earnings stopped after thirty rows                                                              | Complete cursor traversal, preserved history on failure, retry and keyboard focus; no payout capability was added                                                                 |
| Both parties use older conversations/messages        | Conversation API omitted its existing repository cursor; both UIs ignored history continuations | Validated participant/role-owned cursor, both lists and message histories paginated, chronological deduplication, scroll anchoring and abortable reads                            |
| Provider returns from a directly opened chat         | Back could automatically select the same conversation again                                     | Remember the explicit thread selection, leaving the list reachable; both role UIs open the 51st conversation after a failed page and retry                                        |
| All roles act on older notifications                 | The first fifty rows were the only reachable rows                                               | Paged drawers, first-page-only arrival detection, bounded read-all batches of at most 100 observed IDs, partial-failure refresh and existing-route navigation                     |
| Admin restores an unverified account                 | Restoring forced ACTIVE without contact proof; expired registration could no longer recover     | Restore access as PENDING_VERIFICATION until OTP succeeds; preserve last-active-admin protection and revoke unusable sessions; two real HTTP/database registration-recovery cases |

## Required journey evidence

| Area                                                                      | Real stack evidence entry points                                                                                                                                            |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration, OTP, session rotation, roles, logout                        | Authentication lifecycle workflow; `provider-upgrade-session.integration.spec.ts`; `admin-user-restoration.integration.spec.ts`; R17-E profile/logout/fresh-login milestone |
| Customer profile and addresses                                            | R05 real browser suites                                                                                                                                                     |
| Request category, media, publication, bids, acceptance, one booking       | R06, R07 and the seven-case `r18-functional-completion.real-api.spec.ts`                                                                                                    |
| Customer request/booking/completed history                                | `seeker-history-pagination.real-api.spec.ts` (two language cases, 55 records each)                                                                                          |
| Provider onboarding, persisted draft, locations, specialty and schedule   | R08–R10, provider onboarding V2 persistence, repairs and field-authority suites                                                                                             |
| Provider evidence, scanner, return/correction, approval and activation    | Provider journey, Phase 3 recovery, admin review, evidence retention and scanner jobs                                                                                       |
| Provider available work, bid withdrawal/replacement and booking lifecycle | R17-E real HTTP/browser; existing 105-booking closure case; provider My Bids suites                                                                                         |
| Booking communication and older history                                   | R12 real API/browser, conversation HTTP tests, R17-A multi-instance messaging                                                                                               |
| Notifications, ownership, read state, failure and history                 | R17-B real transaction/socket/browser tests, including 105 historical rows for each experience                                                                              |
| Completed work and reviews                                                | R11 and R18                                                                                                                                                                 |
| Customer and provider support                                             | Four R13 real browser cases, plus K06 support operations                                                                                                                    |
| Admin users, settings, analytics and audit                                | R17-D real HTTP/browser (19 cases including recovery); last-admin and stale-authority checks                                                                                |
| Admin/provider subscription and manual-payment operations                 | R30/R31/R33 disposable acceptance; financial authorization and evidence-retention jobs                                                                                      |
| Disputes and moderator decisions                                          | R17-C pilot-cohort acceptance, with production intake policy kept intact                                                                                                    |
| Cross-cutting isolation and recovery                                      | Role capability matrix, foreign-resource denial, CSRF/cookies, cross-replica realtime, R26 security, storage/ClamAV and retention checks                                    |

The CI workflow retains the original fail-closed acceptance gates. Customer
history additionally requires exactly two successful tests; R13 requires all
four cases; R17-D increases from 17 to 19 because two real cases were added.
R18 remains seven cases and the R17-E aggregate remains 44. Skips, failures and
flaky retries are not passing evidence for these dedicated gates.

## Production configuration observed

A read-only transaction on the production database at **2026-11-29 23:40 UTC**
found zero service categories, zero equipment catalog entries, zero active
verification requirement policies, zero published subscription plan versions,
zero active admin accounts and zero active providers. The supported-market
registry was absent. The live and ready endpoints were healthy; these findings
are operational configuration gaps, not a PostgreSQL connection failure.

The owner-approved initial service catalog was previewed with the existing
`service-catalog-init` command, then applied using the migrator service pinned
to the accepted source above. The preview had nine creates and no conflicts.
The public `/v1/services` endpoint subsequently returned the expected three
groups and six selectable specialties, with Arabic and English labels. No
fake users, providers or work grants were created. The temporary migrator
pre-deploy command was removed after successful completion.

The remaining launch configuration must use real owner decisions: supported
markets, the designated admin account, provider verification requirements and
subscription terms/pricing if paid access is intended. This audit does not
invent those policies or grant production privileges to make tests pass.

## Explicit product boundaries

- Provider withdrawals and settlement are deliberately unavailable. A displayed
  booking value is not evidence of a successful payout.
- The live money rail is disabled; sandbox/manual-payment acceptance does not
  establish live payment-provider settlement.
- Some operations exist only through authorized APIs, including catalog
  administration; their lack of a web workspace must not be called a completed
  admin screen.
- Dispute closure does not itself move funds or impose provider sanctions.
- Live in-app calls and live GPS tracking are not certified by booking status
  or messaging tests.

Deployment and final test counts belong to the current PR/run artifacts. Local
unit tests with a mocked network verify interface behavior; the hosted real
stack jobs verify HTTP/database/browser integration. Production observation,
owner approval and actual delivery remain separately identified evidence.
