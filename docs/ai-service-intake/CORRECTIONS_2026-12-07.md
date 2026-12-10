# Service catalog, detailed intake and console corrections — 7 December 2026

## Scope and status

This correction addresses the reported incomplete catalog, generic or mismatched
questions, missing detailed service types, inability to describe multiple jobs in
one request, failed media uploads, repeated unavailable portfolio-image requests,
and session failures while saving a draft.

The preceding delivery covered six specialties. The recovered agreement contains
**22 specialties, “خدمات أخرى”, and “طلب عام”**. This change implements those 24
supported entries and a separate, structured scope for each work item. It does not
replace or delete custom administrator-created categories.

This document records the correction and its validation separately from the
historical three-sprint reports. Final publication, browser, authentication and
frontend results are recorded in the acceptance section below. A source change or
local test result is not evidence that the user's Windows process or a hosted
deployment already runs this revision.

## Complete supported catalog

The canonical identities remain in
[`packages/contracts/src/service-catalog.ts`](../../packages/contracts/src/service-catalog.ts).
The first six slugs retain their existing database identities and relationships.
The broader default names describe their intended scope; a custom administrator
label is preserved by the migration.

| Slug                  | Arabic service name           |
| --------------------- | ----------------------------- |
| `plumbing`            | التمديدات الصحية              |
| `electrical`          | الكهرباء                      |
| `ac-repair`           | البرادات والمكيفات            |
| `cleaning`            | تنظيف المنازل والمحلات        |
| `carpentry`           | النجارة                       |
| `painting`            | الدهان والديكور والأسقف       |
| `solar-energy`        | الطاقة الشمسية                |
| `upholstery`          | التنجيد وإصلاح الأثاث         |
| `masonry`             | البناء                        |
| `fit-out`             | الإكساء والتعهدات             |
| `appliance-repair`    | الأجهزة المنزلية              |
| `heaters`             | المدافئ                       |
| `electronics-medical` | الإلكترونيات والأجهزة الطبية  |
| `smart-home`          | الأنظمة التقنية والمنزل الذكي |
| `flooring`            | الأرضيات                      |
| `tile-polishing`      | جلي وتلميع البلاط             |
| `elevators`           | المصاعد                       |
| `metalwork`           | الحدادة والأعمال المعدنية     |
| `glass`               | الزجاج والبلور                |
| `aluminium`           | الألمنيوم                     |
| `satellite`           | الصحون واللاقطات              |
| `gardening`           | البستنة وتنسيق الحدائق        |
| `services-other`      | خدمات أخرى                    |
| `general`             | طلب عام                       |

Supported catalog coverage does not override an administrator's deliberate
inactive or deleted state. Such entries remain unavailable. A custom category,
such as the additional plumbing category in the screenshot, keeps its ID and
history; a matching-looking label is not authority to delete it or merge users'
existing requests into another category.

## Multiple work items and their invariants

A request contains between **one and twelve** work items. Each has a stable ID,
its own work type and its own answers. The customer can therefore describe, for
example:

| Item | Action and detailed service | Quantity and location                       | Observations or installation scope                                            |
| ---- | --------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| 1    | Repair a ceiling fan        | One fan in the main bedroom                 | Does not run; unusual noise; first noticed several days ago; constant problem |
| 2    | Install light bulbs         | Four lights in the living room and entrance | Existing connections; customer supplies the lights                            |

The action, object, quantity and place are attached to the same item throughout
editing, saving, resumption, review, publication and the professional's request
description. Selecting a fan and lights in one flat field would not establish
which is to be repaired or installed; separate items preserve that association.

The contract is defined in
[`request-intake.ts`](../../packages/contracts/src/request-intake.ts):

- `workItems` is an optional full replacement array on create/update. Each input
  item contains only `id`, `workType` and `answers`.
- Existing `expectedRevision` checks apply to every update, including add, remove,
  reorder and replacement of items. A stale array cannot overwrite a newer draft.
- Stable IDs must be unique and valid. Empty collections, more than twelve items,
  unsupported actions, unrecognized answer keys and invalid values are rejected.
- Safety observations, property type and urgency are shared request fields. They
  are asked and counted once. An item cannot override those shared answers.
- Work areas, material responsibility and the detailed work scope belong to the
  item. Areas and applicable symptoms support multiple selections. If quantities
  or problems differ by location, the customer adds another item.
- A parent change invalidates dependent answers within that item. For example,
  changing a repair to installation removes fault questions and requires the
  installation details. Another item retains its own answers.
- Review is invalidated by an edit. Publication still requires explicit review of
  the current revision, a current supported category and complete valid answers.
- Safety readiness is aggregated across all items. A hazard in any item or the
  shared checklist holds publication. Elevator entrapment is an explicit hazard.
- The first item's existing top-level fields remain available to older clients.
  An older client editing the first item or narrative does not erase the remaining
  items. Database rows with the migration default `workItems = []` resume as one
  `primary` item and are upgraded on their next save.
- The immutable publication snapshot contains the entire item collection and its
  confirmed review. The professional-visible description includes the full
  generated scope and bounded customer narrative; it does not cut later items or
  discard the end of the customer's description.

Authentication, ownership, CSRF, revision checks, idempotency, transactional
publication and immutable-snapshot constraints remain enforced.

## Precise questions and branching

The server owns question IDs, wording, options, dependencies and validation. The
current template version is `2026-12-07.2`.

Repair asks **“ما الذي تريد إصلاحه؟”**; installation asks
**“ما الذي تريد تركيبه؟”**. Replacement, maintenance, inspection and cleaning use
corresponding wording. Planting, building and polishing receive natural
specialty-specific prompts instead of an inappropriate installation verb.

Detailed choices distinguish, for example, ceiling/wall/standing fans,
light bulbs/spotlights/chandeliers/LED strips, socket/switch/dimmer units,
refrigerator types, shower screens, appliance types and equipment configurations.
Subsequent options use the selected object. Fan questions do not offer lighting
flicker; refrigerator installation does not ask for AC room size or outdoor-unit
access. Additional corrections remove such mismatches as router recording,
mirror double-glazing faults, mattress mechanisms, chimney startup and receiver
power failures when the chosen object is a satellite dish.

Customers can select several observed symptoms. A selected leak reveals the leak
follow-up, and deselecting it removes that dependent answer. Repair paths collect
when the issue began and how often it occurs. A specific operating condition or
an “other” observation has a corresponding detail question. General and other
service paths require an explicit written scope instead of treating an unnamed
service as a fully specified job.

Unknown remains an explicit answer and can route the request to professional
inspection. The form records observations and requested work; it does not invent
a technical diagnosis, required replacement part or final price.

AI assistance is bound to the selected work-item ID and draft revision. Its
proposals remain unconfirmed until the customer accepts them. It receives the
selected item's relevant answers and approved active questions; its input does not
inherit another item's saved answer fields. Disabled, unavailable or
invalid model responses retain the guided path.

## Session and media behavior

The web client now uses **`GET /v1/auth/session`** for session restoration. A guest
without an access credential receives an explicit JSON `null` response. A supplied
invalid credential still follows authentication validation and can return `401`;
this endpoint does not convert an actual credential failure into a successful
login. The existing protected `GET /v1/auth/me` remains protected.

Session correction also addresses CSRF-cookie lifetime and refresh coordination.
The authentication regressions verify refresh coordination across requests and
tabs, real JWT validation, identity epochs and private-cache cleanup. A delayed
response from an old account cannot expire a newly established account. The
existing protected authorization boundaries remain enforced.

Local media correction makes the intended storage root independent of the API's
working directory, preserves an unambiguous populated historic root, reports
ambiguous roots, and treats interrupted writes and storage failures explicitly.
Unavailable portfolio media has an honest unavailable state; the client avoids
repeated reads of a photo already reported unavailable.

Use the separate
[local media recovery runbook](../runbooks/LOCAL_MEDIA_RECOVERY.md) for root
selection, the read-only storage doctor, recovery and diagnostic limits. Public
and restricted storage remain separate; permissions and image validation remain
in force.

## Loading and regression gates

The correction retains the existing performance limits. Detailed intake text is
loaded with the request flow rather than the application shell. Leaflet and the
service-specific map renderer load when the customer reaches the location step,
after reviewing the work scope. The location controls, pin behavior and saved
address remain unchanged; the pending map has a fixed-height loading state.

The repository's production bundle measurement and unchanged budget checker
passed **all 10 bundle checks**:

| Brotli-compressed JavaScript | Initial correction | Final loading layout | Existing limit |
| ---------------------------- | -----------------: | -------------------: | -------------: |
| Application shell            |          185.6 KiB |        **182.6 KiB** |        185 KiB |
| Opening the request wizard   |           67.8 KiB |         **32.3 KiB** |         65 KiB |

These are the repository's Brotli-11 measurements, not observed network transfer
times. The deferred address-map increment is 37.6 KiB; the map remains available
at the step where it is used. No service, question or performance limit was
removed to reach these results.

Browser fixtures now model anonymous session discovery separately from the
protected identity endpoint. Real-API selectors use the expanded canonical
labels; internal slugs and scenario coordinates remain unchanged. The R20
storage diagnostic regression also verifies actual compiled workspace-default
resolution from both launch directories, rather than expecting the removed
working-directory-dependent behavior.

## Additive database changes

Apply both checked-in migrations before starting this API revision:

| Migration                                  | Effect                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261207113000_request_intake_work_items` | Adds the draft's `workItems` JSONB column with an empty-array default for existing rows.                                                                            |
| `20261207114000_expand_service_catalog`    | Expands an already initialized catalog, adds missing canonical groups/services and records audit events; updates only recognized original default bilingual labels. |

The catalog migration preserves existing IDs, custom labels, icons, ordering,
parents, inactive states and deleted states. Replaying its reconciliation does not
create duplicate canonical rows or audit events. It does not reseed users,
providers, requests or accounts. An empty database retains the explicit initial
catalog workflow; migration alone does not silently initialize its business data.

For an existing installation, use `migrate deploy`. **Do not run `migrate reset`,
`db push`, destructive development seed, volume removal, or directory cleanup** as
part of this correction. Keep an appropriate database and media backup under the
installation's existing operating process. A rollback must retain the additive
column, existing drafts, published snapshots and stored media.

## Windows local upgrade

These commands have been checked against the current repository scripts and the
[workspace recovery runbook](../development/workspace-recovery.md). They have not
been executed on the user's Windows machine. Run them from the repository root
and stop this repository's API/web watchers before changing generated Prisma
artifacts. Preserve local changes before checking out the reviewed correction
revision; the final PR/commit identifies that revision.

Check the selected branch and runtime first:

```powershell
Set-Location 'C:\path\to\homeservicemarketplace'
git status --short --branch
git rev-parse HEAD
node --version
pnpm --version
```

The repository pins Node `24.21.0` and pnpm `10.32.1`. With the intended correction
revision checked out and those tools available:

```powershell
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }

pnpm --filter @homeservicemarketplace/database generate
if ($LASTEXITCODE -ne 0) { throw 'Prisma generation failed.' }
```

Use the same database configuration precedence as the API. Existing process
variables take precedence, followed by `apps/api/.env.local`, `apps/api/.env`, root
`.env.local`, then root `.env`. The explicit commands below avoid applying a
migration to a different database simply because a package script only loads the
root `.env` file. Check the target database shown by Prisma before proceeding.
Do not paste connection secrets into chat or a report.

```powershell
node node_modules/dotenv-cli/cli.js --no-expand -e apps/api/.env.local -e apps/api/.env -e .env.local -e .env -- node packages/database/node_modules/prisma/build/index.js migrate status --schema packages/database/prisma/schema.prisma
```

A pending-migration status can return a nonzero exit code while correctly showing
which migrations are pending. Once its displayed target is the intended local
installation:

```powershell
node node_modules/dotenv-cli/cli.js --no-expand -e apps/api/.env.local -e apps/api/.env -e .env.local -e .env -- node packages/database/node_modules/prisma/build/index.js migrate deploy --schema packages/database/prisma/schema.prisma
if ($LASTEXITCODE -ne 0) { throw 'Migration failed. Do not start the API.' }

node node_modules/dotenv-cli/cli.js --no-expand -e apps/api/.env.local -e apps/api/.env -e .env.local -e .env -- node packages/database/node_modules/prisma/build/index.js migrate status --schema packages/database/prisma/schema.prisma
if ($LASTEXITCODE -ne 0) { throw 'The migration state still needs attention.' }

pnpm --filter @homeservicemarketplace/api build
if ($LASTEXITCODE -ne 0) { throw 'API build failed.' }
```

The API build includes its database/contracts dependency builds. If image failures
remain, run the storage doctor documented in the media runbook against that built
API and the same environment files. A diagnostic does not move or recover files.

Start the API in its own terminal:

```powershell
pnpm --filter @homeservicemarketplace/api dev:clean
```

After it is listening, verify readiness and the new session route from another
terminal. Use the actual configured API port if it differs from `4000`:

```powershell
Invoke-RestMethod -Uri 'http://localhost:4000/health/ready'
Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:4000/v1/auth/session' |
  Select-Object StatusCode, Content
```

The unauthenticated session check should return `200` with the literal JSON body
`null`. A `404` means the process at that origin does not expose the new route;
resolve the running API revision/origin before starting the new web client.

Then start the web app in its own terminal:

```powershell
pnpm --filter @homeservicemarketplace/web dev
```

Keep the existing correctly paired web/API origin, cookie and CORS settings. The
web command already uses `vite.config.ts`, port `5173` and `--strictPort`. Do not
start a second unnoticed Vite instance on a different port or delete local
configuration to clear a browser error.

## Rollout order

1. Apply the additive migrations to the intended environment.
2. Build and release the updated API; verify readiness, catalog visibility and
   `GET /v1/auth/session` on its actual origin.
3. Release the matching web client after the API route is available.
4. Verify the complete authenticated journey on that revision: choose the service,
   create two differently scoped work items, save/resume, review, upload images,
   publish, and read the complete professional-facing description.

**API before web is required** because the new web session-restoration request
uses `/v1/auth/session`. The existence of code in Git or a successful web build
alone does not establish that the API origin has been upgraded. Do not remove
additive database data when rolling back application code.

## Acceptance evidence and remaining gates

These are correction-specific results. Historical counts from the previous
six-template delivery do not certify this new revision.

| Gate                                                                                       | Recorded result                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intake policy, independent items, concrete specialty scenarios and AI adapter: four suites | **186/186 passed** on the stable corrected backend source.                                                                                                                                                                                                                                          |
| Concrete catalog scenarios                                                                 | All 24 supported categories exercised with actual subservice/observation selections; additional cases reject unrelated equipment options and verify natural verbs and elevator safety.                                                                                                              |
| Real HTTP and PostgreSQL intake integration                                                | **16/16 passed**, including nested DTO validation, ownership, mixed-item persistence/review/publication, immutable snapshot, AI item isolation and legacy empty-array resumption.                                                                                                                   |
| Catalog migration/operator integration with PostgreSQL                                     | **6/6 passed**, including initialized/empty databases, linked IDs, custom wording, retirement, rollback, concurrent apply and idempotent audit events.                                                                                                                                              |
| Media and owner portfolio integration with PostgreSQL/filesystem                           | **86/86 passed**; HTTP regression coverage also exercises six concurrent signed PNG uploads through the production Express parser.                                                                                                                                                                  |
| API TypeScript check                                                                       | Passed after the backend corrections.                                                                                                                                                                                                                                                               |
| Targeted backend/contracts ESLint, formatting and diff whitespace check                    | Passed.                                                                                                                                                                                                                                                                                             |
| Authentication/session regressions                                                         | **104 API tests passed; 140 frontend authentication and provider-activation tests passed.** Independent two-tab reproduction confirms one rotation, two successful replays and no false expiry.                                                                                                     |
| Complete frontend suite and typechecks                                                     | **3,757/3,757 tests passed**, no skipped tests. Frontend and E2E TypeScript checks passed.                                                                                                                                                                                                          |
| API and web production builds                                                              | Both passed using the pinned toolchain and an explicit test API origin for the web build. Existing large-chunk warnings remain advisory.                                                                                                                                                            |
| Browser journeys on the built revision                                                     | **4/4 passed** in Chromium: English recovery and guided fallback, Arabic inspection, conflicting tabs/safety hold, and 24-service visibility plus mixed electrical repair/install with two real PNG uploads. The mixed-item journey recorded **zero API HTTP errors and zero console/page errors**. |
| Delivery and remote checks                                                                 | Review branch: `fix/service-intake-catalog-media-20261207`, targeting `develop`. The PR records its exact head and independent remote CI results; the local results above do not stand in for remote CI.                                                                                            |

The browser gate runs the built web application against the compiled API, real
PostgreSQL, Redis and mailbox OTP delivery. It asserts the saved address ID,
resumed item relationships, exact published description, two attachment IDs and
successful decoding of both persisted image URLs. Pinned fonts and decorative
OpenStreetMap tiles are presentation fixtures; external map-provider availability
is outside this gate. No authentication, draft, request or media API response is
substituted. The supplied Windows screenshot already showed a loaded map; the
isolated runner could not reach those external tile origins.

The real PostgreSQL integration suite substitutes authentication identity,
external AI transport and reservation services where its fixture explicitly says
so. It verifies HTTP validation, CSRF, policy, persistence and transactions, but
is not the final real-login or real-media browser gate. Deliberate database
constraint rejections in that suite are expected negative tests.

### Limits that remain explicit

- The original Windows screenshot does not include the filesystem errno behind
  its upload `500`. The corrected code and regression tests establish specific
  storage/body-boundary behavior; they do not prove which errno occurred on that
  machine. The redacted storage diagnostic is the way to identify a remaining
  local fault.
- Physically missing media bytes cannot be reconstructed from their database
  records. Restore the selected storage root from a backup, or have the owner
  remove/re-upload the affected photo. Showing an unavailable image is not a
  claim that the original file was recovered.
- No live paid AI-provider request was exercised for this correction. Tests cover
  the adapter contract, validation, item isolation and fallback. Actual provider
  acceptance needs the deployed environment's credentials and configuration.
- Invalid credentials, an expired/revoked session and genuine storage failures
  must remain explicit errors. Acceptance requires working authorized journeys
  and appropriate recovery, not an unconditional promise that every possible
  network response is `200`.
