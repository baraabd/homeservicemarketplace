# Sprint TM-02 — Technical response console and safe browser diagnostics

## Purpose and delivered workflow

An administrator needs an immediate, understandable view of technical failures that interrupt provider enrollment. The backend incident and account boundaries are delivered by TM-01; this sprint supplies the bilingual response console, administrator navigation and dedicated staff login.

- `/admin/technical-errors` shows active-ticket and critical counters, filters, occurrence counts, first/last occurrence, assignee and status. An urgent banner in the administration shell links directly to critical incidents. Data refreshes every 15 seconds while the page is visible and supports manual refresh; failed refreshes remain explicit.
- Ticket details show safe route templates, HTTP status, operation, onboarding step, request correlation, storage diagnosis, occurrence history and the audited response timeline. They do not contain raw stacks, request bodies, uploaded files or credentials.
- Responders acknowledge, assign, prioritize, investigate and resolve incidents with a classified resolution and a bounded response note. Version checks and dirty-field updates prevent one responder from overwriting another's work. A concurrent change requires an explicit review of the latest version before saving.
- `/technical/login` accepts the dedicated team's email and password. `/technical/incidents` and its detail routes restore and revoke the normal cookie-backed session. Customer/provider accounts cannot mount this workspace; technical sessions are routed away from marketplace pages. Backend authorization remains independently enforced.
- The administrator can create, deactivate, restore or reset a dedicated technical account from the monitor. No default account/password is provided. Passwords are not retained in mutation results and the backend revokes sessions on disable/reset.
- Provider review dossiers show deferred-step reminders from the selected snapshot, with links to the associated incident. A historical deferral is not represented as a current failure or a completed repair. Incident resolution never completes a provider's unfinished step.

## Browser diagnostics and the supplied screenshots

The working-hours screenshot already shows a successful application save. Its repeated `SyncroRedux`, `classifier.js`, `content.js` and RPC-port messages are absent from this repository and consistent with browser-extension code. This sprint does not suppress browser console errors or attribute the extension to an unverified vendor.

The portfolio HTTP 503 is an application/storage failure. S1 preserves its safe reason code and TM-01 captures server evidence. This console displays whether storage is misconfigured, denied or unavailable. The screenshot does not establish which condition exists on the owner's Windows host.

Authenticated browser reporting observes same-origin application errors and transport failures. It drops extension and third-party script provenance, cancels and ordinary server responses already captured by the API. Only allowlisted metadata enters a bounded in-memory queue; repeated bursts are deduplicated and reporting is best effort. Logout discards pending observations and prevents their delivery under a different identity. The reporting endpoint cannot recursively report its own failure.

Reporting stops at `beforeunload`, before WebKit can reject pending application requests while destroying the document, and aborts an in-flight diagnostic request. `pagehide` keeps it suspended; a persisted `pageshow` safely retries the same bounded metadata with its original deduplication key. If the user cancels the unsaved-work dialog, trusted pointer or keyboard input resumes reporting in the still-visible document. A timer, synthetic event or `defaultPrevented` flag does not establish that navigation was canceled. The observer never prevents navigation or requests its own dialog. Request-generation and live identity checks prevent late responses from consuming a restored queue or replaying one user's report under another user.

## Accessibility and presentation

The console supports Arabic RTL and English, mobile/tablet/desktop, clear ticket priority, native labelled controls, visible keyboard focus, touch targets of at least 44 pixels, dark presentation and reduced motion. The existing provider service and phone improvements remain separate UX-01/UX-02 sprints.

## Verification

- Focused UI and diagnostic tests cover sanitized metadata, extension exclusion, offline retry, recursion prevention, identity changes, filters, unavailable data, storage diagnosis, pagination bounds and concurrent response edits.
- Production Chromium acceptance covers both languages at 375, 768 and 1440 pixels: administrator counters/urgent links, wrong-password refusal without refresh, staff deep-link login through assignment/resolution/logout, customer denial before incident fetch, keyboard focus, touch geometry, overflow and concurrent note preservation. These browser scenarios use explicit presentation fixtures; TM-01 separately proves real PostgreSQL/Redis/HTTP authorization and persistence.
- The administrator dossier tests cover snapshot-specific deferred reminders and incident navigation in both languages.
- All 28 diagnostic unit cases pass, including early departure, canceled navigation, persisted restore, aborts, late success/rejection, bounded retries and cross-tab identity changes. A real WebKit 26.5 production-bundle probe with local HTTP/CORS reproduced 19 native diagnostic XHR faults before the fix. The corrected bundle produced zero faults across ten normal reload iterations and ten accepted dirty-dialog reloads with delayed document/GET responses. Genuine active-page failure and canceled-dialog/trusted-Retry controls each still delivered exactly one sanitized incident and recovered the bookings screen. This isolated diagnostic supplements the unchanged exact-head R35 certification; it does not replace that required gate.
- Web/browser TypeScript, lint, production build and current-head GitHub checks are required before merge. Exact completed results are recorded in the PR acceptance metadata.

Initial combined local verification on develop `33229a7d790ef3787fa4ecb39c6c94b6e26879c7`, with the reviewed recovery, backend and UX changes integrated: **3,927 web tests across 300 files** and **162 production Chromium executions** across the console, technical recovery, basic details, service selection and font-startup suites passed. Browser coverage includes Arabic/English and desktop/tablet/mobile. Web and E2E TypeScript, production build, and scoped lint passed. All ten unchanged R27 bundle gates passed, including onboarding **68.3 KiB / 75 KiB**, authentication **19.9 KiB / 20 KiB**, and shell **184.1 KiB / 185 KiB**. The repository-wide web lint completed with zero errors and its existing warnings. Current-head verification, including the subsequent lifecycle correction, is recorded in the PR acceptance metadata.

The isolated CSRF test fixtures now use one explicit cookie path and deterministic expiry; randomized API test order passed all 38 cases without changing production authentication behavior. Upload-exit fixtures await the actual lazy-mounted basic-details input before selecting a file; all 41 related cases retain their upload, discard, navigation and beforeunload assertions.

### Final combined local verification

After the lifecycle correction, named-service-icon repair and independent phone/service reference reviews, the combined source passed **3,992 web tests across 302 files**, **108/108 Phase 5 reference/visual/responsive cases**, and **162/162 production Chromium workflow cases**. Both language directions and the desktop/tablet/mobile journeys remain covered. Web/E2E TypeScript, scoped lint and production build passed. The ten unchanged bundle checks passed: shell **184.3 KiB / 185**, authentication **19.9 KiB / 20**, onboarding **69.4 KiB / 75**, with restricted libraries still confined to their intended journeys.

The API/contracts/database source matches the separately verified recovery integration, including the reporter shutdown correction. That integration passed 215 focused recovery/lifecycle cases, API types and the real AppModule shutdown-order case against PostgreSQL/Redis after all 91 migrations. TM-01 separately records the exact G3 failure's red-to-green proof and 115 affected technical/API cases; these overlapping suites are not summed. Current-head GitHub workflows, official CodeQL and final live acceptance remain required before merge. These local results do not replace them.

### Authenticated public-startup boundary follow-up

The exact-head Ubuntu startup gate on `db82c12c` found that a restored administrator session started the diagnostic observer while the public selector was still visible. The observer's two runtime imports requested the server CommonJS contracts barrel under the deliberately old Vite configuration. Windows could render the selector before that asynchronous import and therefore missed the same dependency defect. The Ubuntu failure was reproduced locally before the correction.

The observer now imports contract types only. Its local operation/step allowlists use exhaustive typed records, so changes to either shared union require an explicit browser-boundary update; own-key checks also reject inherited object properties. No authentication, monitoring admission, retry or lifecycle behavior is changed. The existing startup test still requires zero public CommonJS requests and the same recoverable administrator-route failure. It additionally waits for an actual sanitized diagnostic report before repeating the public-isolation assertion, removing the render-versus-session race from this negative control.

After the correction, all seven real startup cases passed through `pnpm test:startup`, including development and production-preview transport failures. All 30 focused monitoring cases, web/E2E TypeScript and scoped lint passed. The real production bundle build and ten unchanged size/library checks passed (shell 184.0 KiB / 185, auth 19.9 KiB / 20, onboarding 69.4 KiB / 75). An independent code review found no material blocker. These affected-boundary results supplement the earlier full-suite results; fresh exact-head GitHub checks remain required.

The following CI build also exposed the application's ES2020 type-library boundary: `Object.hasOwn` requires ES2022 even though the E2E configuration accepts it. The two own-key checks now use `Object.prototype.hasOwnProperty.call`, retaining the existing application target and inherited-key rejection. The actual `pnpm --filter @homeservicemarketplace/web build` command, including its `tsc -b` project build, passed after this correction. All seven startup cases and all 30 monitoring cases passed again, alongside E2E types, scoped lint and all ten unchanged bundle checks. The final measured shell is 183.9 KiB / 185, authentication remains within 20 KiB, and onboarding is 69.3 KiB / 75.

### Remaining joined-browser diagnostic

R35 on `2ecf6d3a` passed all six API and 36 browser cases, but its unchanged zero-fault gate recorded one active-phase WebKit native XHR error for the seeker. The previous `OTHER` category cannot distinguish the diagnostic-report endpoint from ordinary business requests, and the shared Axios stack does not prove which caller issued it. The bounded classifier now recognizes only the exact report endpoint as `TECHNICAL_REPORT`; identifiers, hosts, query strings and raw messages remain excluded, and near matches remain `OTHER`. No browser error is ignored and no acceptance assertion is relaxed.

The existing fenced production bundle remained clean in 50 slow-document reload pairs, 90 rapid/preflight/pending-response pairs, 30 background-page pairs and bounded delayed-observer controls. These probes did not reproduce the remaining hosted fault, so no additional application lifecycle change is claimed from those hypotheses. The refreshed R35 run must establish the next observation before final acceptance. The integration also retains the independently reproduced PR285 cookie-fixture correction and its new source ancestry.

## Operating limits and rollback

The monitor records and coordinates repairs; it does not change application code or infrastructure automatically. The browser queue is bounded and transient. A database outage can prevent incident persistence, so protected server logs remain the fallback. No deployment, owner-machine configuration or external notification to a person is performed by this source change.

Revert the console source through a reviewed change if necessary. Keep backend forward migrations and incident/deferral history so operational evidence and provider reminders survive.
