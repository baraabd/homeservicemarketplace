# Provider city reference data

`provider-cities-geonames.json` is a filtered snapshot of the official
[GeoNames cities15000 download](https://download.geonames.org/export/dump/cities15000.zip),
retrieved on 2026-12-06. GeoNames distributes the data under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/).
The upstream archive SHA-256 is recorded in the JSON. Field definitions and
coverage are documented in the [upstream readme](https://download.geonames.org/export/dump/readme.txt).

The snapshot contains 825 places: Canada 526, Saudi Arabia 98, Sweden 111,
and Syria 90. The upstream selection includes cities with more than 15,000
residents or capitals; this is **not a complete list of every town or village**.
Only explicitly enabled operating countries appear in the API. A country
without imported places is unavailable for city selection. Providers whose
city is missing must contact support for a reviewed catalog addition; clients
must not invent a city, change the selected country, or substitute a nearby city.

Names, alternate names, coordinates and source IDs retain the source data.
Only three Arabic display names, also present in the source alternate names,
are explicitly labelled: Aleppo, Damascus and Riyadh. Other alternate names
remain searchable without guessing their language. A missing Arabic display
name falls back to the source name. Coordinates describe a city centre for
display, not municipal boundaries or the provider's chosen working point.

The migration adds these reference rows without modifying existing city rows
or relocating providers. Existing unknown/contradictory work areas remain
readable and require an explicit reviewed correction. New selections and
approvals resolve a country-scoped stable ID (or an exact, unambiguous alias).
Duplicate names within a country are disambiguated by ID.

## Matching equivalent city names

The API ships a deterministic matching index derived from this snapshot. It
allows an ungeocoded request recorded as `حلب` to match a provider who selected
Aleppo, and the reverse, within the same explicit country. It does not rewrite
either record. An alias owned by multiple source places in one country cannot
match a city-only request. A provider's selected stable ID can use that city's
unique aliases even if the provider's canonical city name is ambiguous.

This index is release-versioned reference data. New selections and approvals
still validate the live database catalog; matching equivalence never grants an
approval or chooses a country. Catalog additions need a reviewed source update
and migration, followed by regeneration from the repository root:

```sh
node packages/database/scripts/generate-city-equivalence.mjs
node packages/database/scripts/generate-city-equivalence.mjs --check
```

The existing API Jest suite verifies exact parity with the source snapshot.
Matching uses indexed city-key lists or the existing city-ID index, without
additional per-request database reads. Unknown legacy names keep their prior
exact-key behavior. Coordinate/radius matching keeps its existing authority;
city-name equivalence does not define municipal boundaries.

## Market currencies

The reviewed currencies are SAR, SYP, SEK and CAD, each with ISO 4217 minor-unit
scale 2. Source: the [official SIX ISO 4217 current list](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml),
snapshot published 2026-09-17 and checked 2026-12-06. Adding a currency requires
an explicit contract and database constraint update. No exchange rate or
automatic conversion is supplied.

New service requests snapshot their currency from their explicit canonical
address country. Existing requests with a null currency retain the preceding
SAR quote policy; existing bids and bookings retain their stored currency and
unit provenance. A provider's approved work country controls defaults, but a
quote always follows the request's snapshotted currency.
