# Support service desk acceptance

## Problem and behavior

The operator screen previously fetched its list on entry and fetched a selected
conversation on selection or a local action. A requester message did not update
the operator's list or open conversation live. The data model had only `OPEN`
and `CLOSED`, without assignment, capacity, queue estimates or resolution ratings.

The service desk now records durable ticket numbers, revisions, assignment,
four lifecycle states, closure decisions and owner feedback. The global badge
counts every nonclosed ticket independently of filtering and pagination.
Statistics distinguish current states, current assignees and historical closure
decisions by staff. Reopening retains earlier decisions and ratings.

Operators explicitly claim a waiting ticket, or resume their pending ticket,
before the new UI shows the reply composer. The server retains atomic implicit
claim on a first reply for older clients. A PostgreSQL partial unique index and
operator/ticket row locks enforce one active conversation per operator across
concurrent requests. A pending case keeps its assignee but releases active
capacity. Requeuing another operator's case requires a reason and an audit event.

If the assigned operator account is deleted, its nullable foreign key no longer
blocks the UI: another authorized operator with free capacity can explicitly
claim the still-active or pending ticket. Recovery preserves the conversation
and records the new assignment time without manufacturing a resolution cycle.

Queue estimates use FIFO position, available operator capacity and a default
ten-minute conversation duration. Visible support desks send a heartbeat every
30 seconds; presence expires after 90 seconds. No available staff means no
invented wait-time promise. The displayed estimate is explicitly approximate.

Message mutations and their minimal update hints commit in one transaction.
The existing outbox, Redis and Socket.IO path delivers hints to authorized
participants; protected HTTP reads supply the actual conversation. Typing is
transient and restricted to the owner and assigned authorized operator.
Disconnect, navigation, account changes and delayed subscription acknowledgments
are handled without retaining old ticket subscriptions. Bounded polling and
focus/reconnect reads recover when sockets are unavailable.

The conversation keeps its composer beneath a scrollable history. New outgoing
messages remain visible; incoming messages do not displace a reader viewing
older history. Desktop Enter sends, Shift+Enter adds a line, and composition or
repeated keydown events do not send. Touch devices retain normal newline entry.
An in-flight send disables editing so a later response cannot erase a newer draft.

## Executed locally on 2026-12-06

| Check                                                                | Result                                            |
| -------------------------------------------------------------------- | ------------------------------------------------- |
| R13 support HTTP/database regression                                 | PASS — 17 tests                                   |
| Service desk HTTP/database races, capacity, feedback and permissions | PASS — 12 tests                                   |
| Upgrade from the previous support schema                             | PASS — 2 tests                                    |
| R25 real realtime recovery integration                               | PASS — 15 tests                                   |
| Scoped audit metadata regression                                     | PASS — 23 tests                                   |
| Focused API realtime unit suites                                     | PASS — 117 tests                                  |
| Web realtime/support transport suites                                | PASS — 46 tests                                   |
| Focused support UI and navigation suites                             | PASS — 40 tests                                   |
| Disposable email fixture authorization tests                         | PASS — 22 tests                                   |
| CI environment inventory and its regression cases                    | PASS — inventory check and 7 tests                |
| Repository governance and disposable-fixture regression              | PASS — 653 tests                                  |
| Live database versus Prisma schema diff                              | PASS — empty diff                                 |
| API production build                                                 | PASS                                              |
| Final production-web build and complete E2E TypeScript program       | PASS                                              |
| Final customer/operator and Arabic provider real-browser journeys    | PASS — 2 tests; no failed, flaky or skipped cases |

The final combined API execution contains **46 real integration tests and 23
audit unit tests**: 69 passed, with no failed, skipped or todo cases. The new
HTTP and migration pair contains exactly 14 tests; CI requires all 14 to pass.
The final combined web execution passed all **86 tests across nine suites**.
These final runs include both orphaned-assignment states in the HTTP and UI
regressions. The HTTP cases delete a real synthetic operator and verify the FK
behavior, capacity denial, new assignment/audit data and absence of false
resolution records. CI's new required subjob is registered in the existing
environment inventory; neither the inventory validator nor its gates is relaxed.

The first remote CI run identified a stale Admin browser fixture: the newly
mounted support counter received a generic collection instead of the summary
contract. The shared stub and two custom Admin review harnesses now return an
explicit `AdminSupportSummaryResponse` fixture checked by TypeScript. The exact
failed startup case then passed locally across all eight public/Admin,
English/Arabic and desktop/mobile render/reload combinations; E2E TypeScript,
lint and formatting also passed. Production error handling and browser
assertions were not weakened. Required browser gates rerun on the corrected head.

R27 also caught the full support UI entering the initial seeker-home graph via
the profile's eager import. `HelpSupportPage` now loads only when selected, using
the same lazy import and `AsyncBoundary` pattern as Settings. The unchanged
production bundle measurement reduced seeker-home's Brotli increment from
**64.9 KiB to 56.5 KiB**, below its existing **60 KiB** ceiling; all ten bundle
checks passed without changing a budget. The focused profile/support/navigation
tests passed **34/34**, together with full web TypeScript, lint and formatting.

The final feature browser run used the rebuilt web bundle with explicit Claim/Resume
and passed both journeys in 42.3 seconds. It reported no unexpected application
HTTP failures, console errors or page errors. Screenshots of the customer,
both operators and Arabic mobile/desktop views were retained and inspected.

The existing R13 browser suite also passed all four cases, including lost-response
idempotent retries and support access for a provider denied work access. The K06
notification suite passed all three cases on the final production bundle in
29.7 seconds. It exposed a shared toast dismiss control below the 44 × 44 pixel
touch-target minimum; the final scoped CSS fix enlarges and positions it inside
the toast with reserved text space in both text directions. K06 now measures and
clicks the actual incoming notification's control before it can expire, in
addition to its unchanged responsive touch-target checks. All seven legacy
browser cases passed without changing rate limits or weakening assertions.

## Real-service and security boundaries

Execution uses disposable PostgreSQL 16, Redis 7, SMTP delivery to Mailpit,
cookie-authenticated application HTTP routes and real Socket.IO traffic. New
browser journeys verify received ticket updates, subscription acknowledgments
and bidirectional typing frames, so successful polling cannot masquerade as
live delivery. Static font/icon fixtures isolate external CDN availability;
application API responses are not mocked.

The English desktop journey covers global counters, queue order and capacity,
claiming, both directions of messages and typing, keyboard input, history
scrolling, pending/resume/handoff, required solution text, feedback, reload,
reopen and a new closure. The Arabic mobile provider journey covers the same
requester service-desk entry, waiting, live messages and rating. Browser assertions
include console/page failures and unexpected application HTTP errors.

Negative integration cases cover foreign ticket ownership, unauthorized staff,
permission revocation during a row-lock wait, stale revisions, simultaneous
claims, duplicate message retries, stale closure feedback and reopen/feedback
races. Realtime checks also cover permission changes, private room delivery and
subscription cleanup. New audit metadata is allowed only for its relevant
support event type; message text, solution text and feedback contents are not
added to the audit allowlist.

The upgrade regression creates the previous schema's exact close-consistency
constraint. It caught the need to admit `IN_PROGRESS` and `PENDING` as nonclosed
states. The final additive migration preserves existing messages and backfills
a stable closure decision for old closed tickets. Its enum extension commits
before indexes or checks use the new values. The test also verifies the database
enforcement of one active ticket per operator and rating integrity.

The local executable is Chromium 158, with ordinary TLS, CORS and site-isolation
enforcement. The repository's official CI browser installer and pinned browser
policy are unchanged. Traces/videos are disabled for these authenticated
journeys. These are isolated synthetic accounts; the user's Windows database
and private browser sessions were not accessed.

## Required final-head CI

`support-service-desk-real-api` runs the 14 new HTTP/migration cases and two live
browser journeys against its own services. It also runs all three existing K06
notification and mobile accessibility cases after a natural 60-second cooldown
between suites; server limits are not changed. Strict result checks require
their full counts with no failures, skipped cases or flaky browser reruns.
The job retains `support-service-desk-real-api-evidence` and is a dependency of
both the R18 acceptance verdict and the final CI gate. Existing R13 and realtime
gates remain enabled; K06 now has an explicit required CI execution as well.

Final-head CI, official CodeQL security results, artifact provenance, conflict
status and merge evidence are recorded on the pull request. Local results do
not replace those checks.

## Configuration and rollback

Follow the [Arabic local update and verification guide](../../development/support-service-desk.md).
Generate Prisma and apply `20261206180000_support_service_desk` to the intended
local database before starting the updated API. Do not reset or reseed existing
data. Update the API and web app together.

Live delivery requires `REALTIME_SOCKET_IO=true` and
`OUTBOX_WORKER_ENABLED=true` for the API, Redis, and
`VITE_REALTIME_SOCKET_IO=true` for the web build. Defaults are not changed.
Restart the local processes, or rebuild the web bundle after changing its Vite
setting. No production deployment or production flag activation is part of
this change.

Once new lifecycle states have been used, an older API does not understand all
stored enum values. Prefer a forward fix. A rollback must plan a compatible
state transition while preserving ticket, resolution and feedback history;
deleting the applied migration or its tables is not a rollback plan.
