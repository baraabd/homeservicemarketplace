# Neighborhood publication and Aleppo pilot

V1.1 uses anonymous Nest documents. Public navigation uses real anchors so that a reader can reach the same content without JavaScript. No React hydration is attempted on those documents. The local request flow and the mobile application share a customer-only route. The client verifies the slugs with the API and asks the customer to confirm the editable area hint before opening a draft.

## Publication contract

| Resource                                    | Behavior                                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `/cities/aleppo`                            | Static guide with a link to the public neighborhood directory. React also lists published neighborhoods when available.                    |
| `/cities/aleppo/neighborhoods`              | Arabic directory with a city fallback when the rollout is disabled. Always excluded from indexing.                                         |
| `/cities/aleppo/neighborhoods/hamdaniya`    | Overview. Optional last segment is a catalog service slug. A service page requires a separate row and separate assessment.                 |
| `/r/customer/neighborhood/aleppo/hamdaniya` | Customer handoff, optionally followed by a service slug. No arbitrary destination, address, tracking data or trusted location is accepted. |
| `/v1/neighborhoods/aleppo`                  | Public discovery projection. Appending a neighborhood and optional service resolves only that exact current context.                       |
| `/sitemap-neighborhoods.xml`                | Only eligible canonical URLs. The date comes from content or publication changes.                                                          |

The Nginx publication map runs before the public city fallback. The proxy drops credentials, cookies, query parameters and request bodies. The anonymous API HTML has a transport-level noindex header. The web origin uses the evaluated robots directive and a matching meta tag. CSP allows the reviewed style hash and no executable scripts. Both structured data and the strict public Zod projection are escaped as inert JSON. Never expose a database ID or a private contact or address in editorial copy.

The pilot is restricted to the Syrian Aleppo row `geonames-170063`. All route keys use 1–64 lowercase ASCII kebab-case characters. The database reserves each slug within the city across all districts. To rename, demote the current route and insert or promote the replacement for the same neighborhood in a single transaction. Keep historical rows. The public controller resolves each alias directly to the current canonical URL with 301. Check neighboring link selections on rename. Unknown and draft pages return 404, withdrawn pages 410, and a failed data read 503 with Retry-After. A published area accepting requests can remain readable without active coverage.

Eligibility requires the active location and relevant service, a published page, actual request acceptance, a distinct local body of at least 180 characters, a description of at least 40 characters, a current content review and no manual hold. Coverage requires an explicit neighborhood area, verified and eligible professional, active specialty within plan limits and the ability to submit bids. An overview can have providers in other specialties. Availability for the customer's exact job is evaluated separately.

Go to **تحليلات الزيارات → إدارة المقالات → فهرسة صفحات الأحياء** as the primary administrator. Review copy, sourcing and actual request availability. Approve only the reviewed revision. A separate recorded per-page exception with a reason of 10–350 characters and a custom request message is required to index without verified coverage. Both writes use the existing owner decision safeguards. A manual hold always wins. Material copy and guidance changes invalidate both approvals. A deployment never grants an exception.

The live database gate runs before cache lookup. Redis caches the rendered public projection for at most 300 seconds using a content fingerprint. Bump the renderer version when a template-only change leaves the DTO and stylesheet unchanged. Cache unavailability falls back to rendering. Keep `ServiceRequest.verifiedNeighborhoodId` empty unless an independent trusted location verification process assigns it. Activity statistics and participant data are outside this release.

## Pilot operation

1. Verify recovery from backup, both signed release revisions and the migration. Confirm the location inventory before applying the pilot. The one-time SQL runs independently of normal migrations and refuses any existing district or rollout key. Reconcile existing catalogs manually, preserving their IDs and approvals.
2. Run the exact reviewed [pilot file](../packages/database/prisma/pilots/aleppo.sql) using the release's migration bundle and a trusted database session with error-stop enabled. Verify the SHA-256 against the reviewed file before executing. The transaction creates one catalog grouping named مدينة حلب, five neighborhoods and five independent request guides. It enables only the Aleppo feature flag. It creates no users, reviews, provider claims, price ranges or search approvals.
3. Check that the directory has five working links and each page links to the other four. Verify that the customer handoff asks for confirmation, and that page markup and the sitemap agree. Do not advertise or submit an empty neighborhood sitemap. When at least one URL meets the gate, submit the XML in Search Console and inspect those URLs individually. An accessible page or successful live inspection is not evidence that Google has indexed it.
4. Only expand into individual services after real coverage, unique reviewed copy and the first search checks. The target range of 20–30 service pages is conditional. Avoid generating a city-by-service matrix.
5. For an emergency stop, set the existing `PlatformSetting` key `neighborhood-seo.aleppo` to JSON boolean false using an authorized change. This removes listings, handoff data and sitemap entries on the next read. Retain the additive database structures and decision history when rolling back to the prior approved images.

Names were cross-checked against the [Aleppo neighborhood directory](https://www.aqarhalab.com/aleppo-neighborhoods) and the [UN-Habitat Aleppo city profile](https://unhabitat.org/sites/default/files/documents/2019-05/aleppo_city_profile.pdf). The grouping is for catalog navigation only. It makes no claim about municipal boundaries, verified addresses or present-day provider coverage.

## Verification from the repository root

Use an isolated PostgreSQL test database with all migrations applied for the gated suite. The fixture prefix isolates the records created by the integration test. The pilot SQL belongs in a separate empty test catalog for its one-time import check.

```sh
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database build
(cd apps/api && NODE_OPTIONS=--max-old-space-size=4400 pnpm exec tsc --noEmit)
(cd apps/api && RUN_DB_INTEGRATION=1 pnpm exec jest --runInBand 'neighborhood|bids.service.spec|provider-bookings.service.spec|/requests/requests.service.spec')
(cd apps/web && pnpm exec vitest run src/runtime/links.test.ts src/app/features/landing/local src/app/features/editorial src/app/features/landing/search-build.test.ts --maxWorkers=2)
(cd apps/web && pnpm build)
(cd apps/api && NODE_OPTIONS=--max-old-space-size=4200 pnpm exec nest build)
curl -fsSi https://bamrak.com/cities/aleppo/neighborhoods
curl -fsSi https://bamrak.com/cities/aleppo/neighborhoods/hamdaniya
curl -fsS https://bamrak.com/sitemap-neighborhoods.xml
```
