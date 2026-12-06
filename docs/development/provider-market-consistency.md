# Provider market, currency and media consistency

## Diagnosed failure paths

The reported checkout was `7d1d4b4f`, while its running native API returned
`404` for the protected work-area route. Restarting exposed an outdated
generated Prisma Client: the new work-area relation, revision and audit enums
were absent. After generation, migration and restart, the anonymous route
returned `401`, which establishes registration and authentication protection.
It does not establish an authenticated approval or an OTP delivery result.

The application also had independent inconsistencies: the shared profile
editor could submit a provider's city through the old direct-edit path;
country and display-city text were independent; the map could retain an old
point or depend on a failed external city lookup; and new quote forms assumed
SAR. The financial pages requested protected records before checking the
account's financial permissions.

The portfolio log contained `ERR_STREAM_PREMATURE_CLOSE`,
`ERR_STREAM_UNABLE_TO_PIPE`, `ERR_HTTP_HEADERS_SENT` and the `DEP0137`
FileHandle warning. An already disconnected HTTP response could reject a
pipeline before it owned the source file. The exception filter then attempted
another response after headers had been committed.

## Operating area rules

| State                     | Allowed operation                                     | Effective area                                 |
| ------------------------- | ----------------------------------------------------- | ---------------------------------------------- |
| Registration draft        | Choose an enabled country and a city from its catalog | Draft selection, validated by the API          |
| Accepted provider         | Submit a work-area change request                     | Existing approved country, city and point      |
| Pending review            | View or cancel the request                            | Existing approved area and pricing defaults    |
| Administrator approval    | Apply the reviewed request with its expected revision | New country, city, point and timezone together |
| Rejection or cancellation | Retain the recorded decision                          | Existing approved area                         |
| Contradictory legacy data | Request an explicit correction                        | Review is required; no guessed relocation      |

All writers validate the country/city pair. `cityId` is the canonical catalog
identity; compatibility names must match an exact, unambiguous alias within
the selected country. A country change clears an obsolete draft city/point.
An accepted provider cannot bypass review using profile editing or onboarding.
The shared profile editor also keeps a provider's work area separate from the
same user's personal customer address.

Request visibility, detail access, bidding and notification recipients also
require the explicit request country to match the provider's country. A city
name or the optional `near` browsing input cannot select a different country.
Legacy explicit country labels are normalized read-only; an unknown country
does not grant access. The existing city/radius rule still applies within that
country.

City-only matching recognizes exact, unambiguous catalog aliases within that
country, including `Aleppo` and `حلب`. A selected provider city ID can retain
its unique aliases when a display name is shared by two places. Ambiguous
request text cannot identify either place. The same released equivalence data
is used by feed, detail, bids and notification recipients without additional
catalog queries or historical address rewrites. Notification dispatch and
delivery recheck the current request location rather than an old queued city.

The catalog's provenance, coverage and currency sources are in
[the database reference-data notes](../../packages/database/reference-data/README.md).
It is a reviewed subset of places, not every town worldwide. Missing places
require a catalog addition through support. Existing valid country/city names
may resolve read-only to a unique catalog entry; the migration does not rewrite
providers' areas or approve a move.

## Currency and maps

The approved country provides the default operating currency. A new customer
request records the currency of its explicit address country, and every bid
must use that request's recorded currency. This distinction preserves old
requests: a null request currency means the previous SAR quote policy, even
when its address is Syrian. Existing bids and bookings retain their stored
currency and amount-unit provenance. No exchange rate, multiplication or
automatic conversion is performed when an operating country changes.

Wallet totals and charts select one currency explicitly. Historical currencies
remain selectable and are not added together. An empty wallet follows the
approved market. Approval invalidates the dependent views so a reload is not
required to obtain the new defaults. Subscription payment records retain their
own monetary terms.

The jobs map uses the verified country/city pair and its source-backed center,
or a valid approved working point within the configured market envelope.
A city center is display metadata, not a secretly saved work pin or municipal
boundary. Contradictory saved data offers a review path. Tile-loading failure
offers a retry while the request list stays available. Device GPS does not
change an accepted operating country or city.

Workspace navigation unmounts the previous route immediately and keeps the
new route's fade-in. This prevents a second navigation from waiting forever
on an invisible nested Edit Profile exit animation. Reduced-motion behavior
and the notifications drawer's separate animation remain available.

## Access and media behavior

`GET /v1/money/access` returns the authenticated account's fresh self-read and
self-purchase permissions, with `private, no-store` caching. Financial screens
use those flags before requesting protected data. The protected controllers
continue to enforce provider role and fresh grants independently. Neither an
administrator label nor the existence of a provider profile creates a financial
grant. Read access is separate from permission to purchase.

A terminal work-area read error stops automatic retries across remounts,
focus, reconnect and polling. The error remains visible with manual retry;
the client never falls back to an old direct-edit API.

The shared media responder owns and closes opened sources even when the browser
leaves before piping starts. Expected client disconnects end the response
without an extra error envelope. Actual storage, read and size errors remain
errors and retain their logs. Private evidence authorization/auditing and media
cache/security headers remain enforced. The global exception filter never
writes a second JSON body after a response is committed or closed.

The reported `Syncoredux`/`classifier.js` messages were not found in application
source. Their filenames suggest an injected browser-extension script; inspect
the console source URL to establish its origin on the affected machine.
Browser acceptance uses a clean Chromium context. Application changes do not
suppress these messages or claim to repair an unidentified external script.

## Updating a local checkout

After selecting the tested source revision and stopping this repository's
watchers, run from its root:

```powershell
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed." }

pnpm --filter @homeservicemarketplace/database generate
if ($LASTEXITCODE -ne 0) { throw "Prisma generation failed." }

pnpm --filter @homeservicemarketplace/database migrate:deploy
if ($LASTEXITCODE -ne 0) { throw "Migration failed." }

pnpm --filter @homeservicemarketplace/api dev:clean
```

Use the intended local database. The forward migration
`20261206060000_provider_market_city_currency` adds catalog data and nullable
identity/currency columns and extends the bid/booking currency constraints.
`20261206061000_request_country_matching_index` adds the corresponding
country/status/city matching index.
It does not reset data, relabel monetary rows or approve existing change requests.
See [workspace recovery](workspace-recovery.md) for stale dependencies, locked
Prisma engines, port conflicts and the read-only post-start runtime doctor.

Publish the compatible API/schema and web source as one reviewed release.
An application rollback must account for newly recorded non-SAR requests and
bids: reverting to a SAR-only writer is not a safe currency rollback. Prefer
a corrective forward release; preserve all recorded amounts and currencies.
Production deployment remains a separate release operation.
