# Application incident coverage

The existing error monitor is available to authorized responders at `/admin/technical-errors` and `/technical/incidents`. An administrator still needs the technical role to inspect reports. A report cannot replay a payment, send a message or retry a customer action.

## How to investigate

1. Open a ticket and check its latest application, affected operation, status, last occurrence and count. Open an occurrence for the initiating page, request method, duration and the suggested check. A shared endpoint can affect more than one app.
2. Use a server request reference with logs for the matching release and time. A browser event reference identifies a delivery attempt and may have no corresponding server request. For a runtime fault, use the bundle, line and column when available.
3. Assign the ticket, reproduce with a test account, correct the underlying issue and verify the original operation before resolving it. A later occurrence can reopen a resolved ticket.

## Capture boundaries

| Source         | Capture and controls                                                                                                                                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP           | The Nest filter and response completion middleware share a single request observation. Unexpected 5xx responses include directly written replies. Probes, reporting failures, routine validation, authorization denials and deliberate cancellations are excluded.                             |
| Web requests   | Shared Axios interceptors retain the initiating surface and classify missing responses, timeouts and uncorrelated upstream 5xx. API responses with a request reference or error envelope remain server-owned. Signed uploads, location lookup, Socket.IO and voice use fixed operation labels. |
| User interface | Runtime errors, React boundaries, application promise rejections, first-party resource failures, final query and mutation errors and selected local recovery paths use the same session-scoped queue. No raw console interception is required.                                                 |
| Startup        | A separate public POST accepts two enumerated labels, returns no data and grants no incident access. It omits credentials and referrers. The server allows six requests per IP per minute and one capture per application and signal every five minutes across replicas.                       |
| Realtime       | The server reports at most one connection, delivery or voice incident per phase per minute per replica. The browser ignores intentional disconnects and expired sessions.                                                                                                                      |

Raw messages, response bodies, credentials, query strings, file URLs, coordinates and stack traces are excluded from the diagnostic payload. The authenticated endpoint associates occurrences with the verified actor for existing recovery rules. Application labels are diagnostic hints only. Anonymous startup signals have no actor.

Delivery is best effort. A session holds up to 20 unsent reports and suppresses repeated signatures for a minute. Navigation and account changes fence off pending work. A closed tab, prolonged outage, exhausted budget or unavailable incident store can prevent delivery. A handled business rejection or an exception swallowed before an observer sees it produces no technical incident.

## Adding a feature

- Use the existing API and QueryClient. ESLint checks direct transport use outside the adapters. A new transport needs a reviewed fixed route, a captured dispatch context, cancellation handling and a regression test.
- For a local catch that consumes a technical failure, capture `watchClientAction()` before starting work or use `onActionFailure` with the lifecycle guard. Do not copy the error text. HTTP errors and cancellations already have owners.
- Add static path words to `packages/contracts/src/technical-routing.ts`. The registered-controller integration test checks the redacted templates. Vite embeds only the reviewed metadata needed before sign-in. New operations require typed Arabic and English titles.
- Keep the ordinary report endpoint authenticated and CSRF protected. Do not forward the monitor's own failures into its reporting queue.

## Verification

The local run covered 115 tests across five PostgreSQL and Redis integration suites. Nest route discovery found 326 distinct normalized paths and 371 method and path combinations. This checks route coverage and does not individually inject failures into every business operation.

The local Chromium preview used mocked API responses. The 45 distinct scenarios included all three app surfaces, input preservation, upstream gateway failures, startup, incident review, portfolio uploads and onboarding recovery. Two existing scenarios timed out under concurrent load and passed twice in isolation. Seven startup checks also passed. GitHub run results belong to the exact pull request head.

No database migration, new dependency or feature flag is required. Release the API before the web client so new operation names can be accepted. Roll back the web client first, then the server. Existing tickets remain in the same tables.
