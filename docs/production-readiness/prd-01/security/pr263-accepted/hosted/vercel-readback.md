# Vercel hosted frontend readback

Observed **11 December 2026, 02:34:44 UTC / 03:34:44 Europe/Stockholm**.

This is a read-only provider metadata check. It confirms which source versions Vercel associates with the two HSM custom domains. It does not claim that a hosted user journey or backend request succeeds.

## Current domain-bound deployments

| Purpose    | Discovered Vercel project    | Verified custom domain         | Actual alias deployment            | State / target     | Source branch and SHA                                  | Created (UTC)            |
| ---------- | ---------------------------- | ------------------------------ | ---------------------------------- | ------------------ | ------------------------------------------------------ | ------------------------ |
| Production | `homeservicemarketplace-web` | `findservice.site`             | `dpl_8xWyu8EWxbxLT7yVLKDvUrgJQL1g` | READY / production | `main` · `3a73ff52b7d19a67c6c30279ea31038c186abb27`    | 2026-12-01T12:53:51.777Z |
| Staging    | `hsm-staging-web`            | `app.staging.findservice.site` | `dpl_6mJ6j3SvenwyXFCzgXKcYzn2VPD5` | READY / staging    | `develop` · `b95e6b9dff689bab5257183fccd3376a2de04245` | 2026-11-12T10:20:50.310Z |

Both deployments explicitly identify GitHub repository **baraabd/homeservicemarketplace** in provider metadata. Both project-domain records are verified. The staging domain is assigned to branch `develop`; the production domain has no explicit branch override. Exact `get_alias` reads bind each domain to the deployment above.

**Neither domain references published PR #263 head `9394ab024d3446d2ba940fe677247f2d055f80d3`, published at 02:19:50 UTC before this 02:34:44 UTC observation.** The earlier backend audit used historical head `559bb3c6f27cd3fa90c4a1c113339a72e8d3c287`; neither observed alias points to that head either. The comparison was corrected from the coordinating agent's published PR metadata without re-querying Vercel. Original provider observations and their timestamp are unchanged. This check compares source SHAs only; it does not establish ancestry or infer which individual code changes an older source contains.

## Latest attempt versus domain-serving artifact

The production project's latest overall deployment is the same READY deployment currently returned for `findservice.site`. In the five latest production deployment records, two are READY and three earlier records are ERROR.

The staging project's latest overall deployment is **CANCELED**:

- Deployment: `dpl_J2GPs3ngcD722AadxnF6vumH1ziY`
- Created: 2026-12-10T13:19:36.454Z
- Branch: `control/r27-mongo-20261210-repair`
- Source: `04b6ed9ecd3c611bec07746e0c0ed8a4d62bc76a`
- Target: null

All five latest staging project records are canceled control/repair branch attempts. Their status does not replace the independently verified custom-domain binding to the older READY `develop` deployment. A separate `list_deployments(branch=develop, limit=1)` returned that same READY deployment.

## Scope and evidence

Account discovery returned **17 accessible projects**, with no next page. Only the two HSM matches were retained. Project metadata was read before selecting deployment and domain scopes. Five latest deployments per project were reviewed; full deployment history was not inspected.

Evidence is in [vercel-readback.json](vercel-readback.json). It retains project IDs, deployment IDs, timestamps, state, branch/SHA provenance, verified domain mapping, pagination and the read-only request scopes. It excludes unrelated projects, creator/account personal details, environment values and protection bypass data.

The connector's deployment detail responses were requested with `withGitRepoInfo=true`; no separate `gitSource` object was returned. Source provenance is the explicit `githubCommitSha`, `githubCommitRef`, `githubOrg` and `githubRepo` metadata in deployment details and deployment-list records. Domain binding uses the exact alias lookup, because a deployment detail's `alias` array alone did not list both custom domains.

## Production implication and limits

Vercel reports frontend artifacts as READY. The separate [Railway readback](hosted-refresh-2026-12-11-021250z.json), observed at 02:12:50 UTC, recorded both backend environments with **10 OFFLINE services and zero active deployments**. These two observations are compatible: a frontend artifact can remain ready while backend services are offline.

The current frontend API base URL, HTTP behavior and full hosted Admin/Provider/Seeker journeys were not inspected by this metadata-only task. No production acceptance is established by these Vercel records.

No deployment, rebuild, variable/domain update, promotion, authentication probe, browser operation, or application mutation was performed.
