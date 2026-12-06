# Marketplace account and request visibility acceptance

## Finding and scope

The customer and provider routes use the authenticated account, not independent
sessions selected by the route name. The reported customer screenshot displays
the provider's name, and the user confirmed both windows share one Chrome
Incognito session. This is consistent with creating customer requests as the
provider. The user's Windows database and the ownership of its existing requests
were not accessible from this test environment.

The available-request feed deliberately excludes the provider's own requests.
The same authority is enforced by request detail and bid creation. These guards,
geographic matching, approved services and work-access requirements are retained.

The request wizard now shows the actual signed-in account before publication and
explains the provider's personal-request behavior. The provider request list
explains its scope and links to the account's customer requests, including when
the list is empty. Existing cross-tab identity synchronization is covered by a
real logout/login regression; no new authentication mechanism is introduced.

## Executed locally on 2026-12-06

| Check                                                  | Result                                      |
| ------------------------------------------------------ | ------------------------------------------- |
| Focused authentication/session regression suites       | PASS — 41 tests                             |
| Root lazy wizard and JobWizard suites                  | PASS — 36 tests                             |
| Provider workspace suite                               | PASS — 49 tests                             |
| R17 provider HTTP/PostgreSQL suite                     | PASS — 32 tests; no failed or skipped cases |
| Separate-context and shared-context browser acceptance | PASS — 2 tests; no failed or skipped cases  |
| API build and web production build                     | PASS                                        |

The HTTP and browser runs used real PostgreSQL 16, Redis 7, SMTP delivery to
Mailpit, cookie sessions and the application API. Both work-access and
verification enforcement were enabled. No marketplace API response, ownership
guard or eligibility response was mocked. Initial approved services and the
provider's work grant are synthetic fixture setup; the separate administrator
review journey is outside this regression's scope.

The browser accepted these behaviors:

1. A separate customer publishes Plumbing and Electrical requests from the real
   wizard in Aleppo. Their owner, country, city and coordinates are read back
   from PostgreSQL; an eligible independent provider receives both in the feed,
   sees their map pins and cards, and opens the corresponding request details.
   Both remain present after reload. The Arabic request-list explanation is
   visible at a 393 × 852 viewport.
2. Two tabs sharing one cookie store switch accounts through actual logout,
   login and OTP verification. The peer tab updates identity and discards its
   old draft and request cache. A personal request created by the provider is
   excluded from their own marketplace, and its provider detail and bid routes
   return 404. The other customer's request remains available.

Verified repository font/icon fixtures isolate external CDN availability; API
responses remain real. Traces and videos are disabled to avoid retaining live
session credentials. The local browser executable is Chromium 158, with ordinary
TLS, CORS and site-isolation enforcement; the existing CI browser installer and
pinned browser policy remain unchanged. The animated list control is activated
with its native Enter key, and map pins are opened by ordinary pointer clicks.

Local repeated runs exposed fixture timestamp and cleanup issues; fixture work
grants now use UTC timestamps and only each case's synthetic requests are retired
after the assertions. Popup removal is awaited before opening the next pin.

## Required final-head checks

The new browser cases are imported by the existing R09 real-service entrypoint.
The two new HTTP cases are part of R17, and its strict aggregate acceptance count
is raised from 46 to 48. No check is disabled or allowed to fail. Final CI,
CodeQL, conflict status and merge evidence are recorded on the pull request;
this document does not substitute local execution for those checks.

## Local verification and rollback

Follow [the Arabic account-isolation and update guide](../../development/marketplace-account-visibility.md).
Use separate browser profiles, or one regular and one Incognito session. Existing
requests keep their original owner; create fresh requests from the intended
customer account when retesting. No database reset or ownership rewrite is needed.

Rollback is a normal code revert. This change contains no schema migration,
permission change, feature-flag activation or deployment.
