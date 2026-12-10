# HSM hosted readiness audit — 10 December 2026

This is the dated, read-only inspection snapshot. Source identities and service states below describe that inspection; subsequent PR repairs do not retroactively change its evidence. See [the current register](README.md) for later candidate identities and check results.

## Decision and scope

**Hosted production acceptance is blocked.** Both designated Railway environments have zero active deployments and all ten services are offline. Public API readiness endpoints return Railway's 404 “Application not found.” The public web shell still returns 200, but that does not establish a working application journey.

This was a read-only audit. No deployments, environment/config changes, OTP messages, external provider calls, resource purchases or promotions were performed. Secret values were neither requested nor included. Environment-variable names are metadata only.

Sanitized observations are in `hosted-readiness-2026-12-10.json`; operational command values are omitted from the published evidence.

## Release identities

| Component              | Resource                                                                                           | Observed release/state                                                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vercel production web  | `prj_YPWCvQrGCiVIweinDodgBXIPFxtH` / `homeservicemarketplace-web`                                  | `dpl_8xWyu8EWxbxLT7yVLKDvUrgJQL1g`, READY, source `main@3a73ff52b7d19a67c6c30279ea31038c186abb27`; findservice.site alias verified                                                         |
| Vercel staging web     | `prj_mx6xrXRL5pvx3iD9XvAflKHnwi9B` / `hsm-staging-web`                                             | Newest READY deployment `dpl_6mJ6j3SvenwyXFCzgXKcYzn2VPD5`, source `develop@b95e6b9dff689bab5257183fccd3376a2de04245` (12 Nov); newest attempt `dpl_EqiSyo5NFChzWxNxehGEAHxnsR22` CANCELED |
| Railway production     | project `f427bb19-ffcf-40db-9cb8-ec29113f9061`, environment `10e1f17c-b6ae-4e68-94c8-eb44a9a80d86` | All ten services offline, zero active deployments                                                                                                                                          |
| Railway production API | service `84511c91-93f4-4976-a7b8-a67cfb124d8c`                                                     | Newest API history `0e12f989-183d-4068-9490-5cc2fe1e51dd`, source `main@3a73ff52b7d19a67c6c30279ea31038c186abb27`, created 1 Dec, REMOVED updated 9 Dec 07:03:23Z                          |
| Railway staging        | project `df652344-efe8-4915-9156-411711e5d817`, environment `621b44d1-dc9b-4946-8b5f-43096f41b74d` | All ten services offline, zero active deployments                                                                                                                                          |
| Railway staging API    | service `9551b8a9-32b6-440c-8700-e9c6f2731f73`                                                     | Newest API history `41959d66-1d43-45b8-ac98-68a36fe4ab4f`, source `develop@b95e6b9dff689bab5257183fccd3376a2de04245`, created 12 Nov, REMOVED updated 9 Dec 07:03:26Z                      |

Vercel team: `team_LGL2uTTsmbGU72EMvonS1E5j`.

**Tool interpretation:** Railway's describe-environment/describe-service latestDeployment points to older FAILED deployments (12 Nov staging; 29 Nov production) because newer releases were removed. The stronger current evidence is environment-status plus list-deployments: the current state is offline, and newer deployments existed before removal. Do not describe the old failure as the proven reason for today's outage.

## Public boundary checks

| Request                                               | Result                                                                           | Meaning                                                |
| ----------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| GET https://findservice.site/                         | HTTP 200, HTML; CSP references https://api.findservice.site                      | Web artifact reachable; full UI behavior not certified |
| GET https://api.findservice.site/health/ready         | HTTP 404, Railway JSON “Application not found”; request `r8iJIxuRQ4OibN8aAXC71g` | No serving production API behind the domain            |
| GET https://api.staging.findservice.site/health/ready | HTTP 404, Railway JSON “Application not found”; request `j5HSlkZgT1it2Bq4oB_USg` | No serving staging API behind the domain               |

Railway domain-status reports both API domains verified, certificates VALID, CNAME records PROPAGATED, target port 4000. Vercel reports findservice.site verified. This is runtime unavailability, not a demonstrated DNS/TLS misconfiguration.

Application-level verification stopped at this first broken boundary. No signup, OTP, storage write, AI, booking or role journey was attempted against the offline API.

## Observed shutdown evidence

Bounded production deployment logs for 9 Dec 06:55–07:10Z show:

- “Stopping Container” at 07:03:23Z.
- PostgreSQL connection termination with SQLSTATE 57P01 and “terminating connection due to administrator command.”
- Redis lookup failure after the shutdown and graceful SIGTERM handling.
- Failed outbox shutdown lease release after the database connection had closed.

This supports a coordinated environment stop. It does **not** identify the actor, business reason, billing reason or authorization for the stop. Existing volumes remain listed; their contents and recoverability were not tested.

## Configuration observations

- Both API services use repository root context, `apps/api/Dockerfile`, and `/health/ready`.
- Staging is pinned to source `b95e6b9d…`; production source is `3a73ff52…`. The current PR #261 release is not deployed.
- Existing runtime dependencies include PostgreSQL 18, Redis 8.2, self-hosted MinIO, ClamAV, edge proxy, mail-test, bootstrap and migration services. Compare these versions with the accepted CI/runtime contract before claiming parity.
- Railway bucket inventory is empty, but a separate MinIO service and object-data volume exist in each environment. Empty Railway-native buckets do not prove absent object storage.
- The API service variable names include S3 and SMTP settings. Production also includes Green API/WhatsApp names. Staging does not list Green API/WhatsApp names.
- The PR head inspected at that time, `101fa590…` (`apps/api/src/config/env.schema.ts`, blob `4f2161f848a0636d0c80080eab96624251f411af`), expects `OPENAI_API_KEY` and `OPENAI_MODEL`. Neither API service variable-name list contains them, and shared-variable inventory contains no AI settings. `REQUEST_INTAKE_AI_ENABLED` defaults true, so absence of the enablement variable alone is not a defect. Live provider access/quality remain unproved.
- Production has a pre-existing, non-destructive staged patch `d58872c9-51ad-42d3-973d-da7402b1296a` (30 Nov): source commit same-to-same `3a73ff52…`, plus `SOURCE_SHA` and `HSM_SOURCE_SHA` variables. Preserve/reconcile it before applying new release configuration; it was not committed or discarded.
- Vercel staging deployment protection is `all`; production is `all_except_custom_domains`. A protected staging access method is needed for hosted browser acceptance.
- Frontend settings list `VITE_API_URL`, onboarding, realtime, cookie-prefix and CSP fields for the appropriate targets. Values were not decrypted or certified.
- Production's Vercel environment metadata labels `RESEND_API_KEY` with `securityIssues: ["readable-secret"]`. This is a platform metadata finding, not evidence that the secret was published in a bundle or leaked. No value was read.

## Backups and monitoring

Railway list-service-backups returns **no backups and no schedules** for both:

- Production Postgres `315117a6-ec2f-4eac-a58a-9999dbed411a`.
- Production object-store `0d78dae2-5235-49c6-8fdd-f0ea62e30341`.

This does not rule out an independently maintained external backup. No restore drill or external-backup evidence was available.

Railway list-monitors returns an empty list in both environments. This does not rule out an external monitoring/alerting service.

## Required acceptance sequence

1. Reconcile the reason the environments were stopped, existing staged changes, source identity and operating intent. Retain all data volumes.
2. Establish working staging dependency services from accepted configuration. Verify PostgreSQL/Redis connectivity and versions, private TLS, S3/MinIO allow/deny and scanner readiness.
3. Produce and pin the accepted release candidate; run migrations before the matching API, then deploy the compatible web build. PR #261 requires updated API before web because of its session contract.
4. Prove `/health/ready`, runtime/source identity, migration identity and same-source web/API release.
5. Exercise actual WhatsApp delivery, SMTP where required, real storage/image bytes, live external AI in Arabic/English, and three-role end-to-end flows.
6. Establish backup schedule or documented external equivalent, perform a restore test, and demonstrate real alert delivery.
7. Only then make an explicit production acceptance decision and execute a controlled production rollout with rollback/recovery evidence.

## Source links

- [Production Railway environment](https://railway.com/project/f427bb19-ffcf-40db-9cb8-ec29113f9061?environmentId=10e1f17c-b6ae-4e68-94c8-eb44a9a80d86)
- [Staging Railway environment](https://railway.com/project/df652344-efe8-4915-9156-411711e5d817?environmentId=621b44d1-dc9b-4946-8b5f-43096f41b74d)
- [Production Vercel deployment](https://vercel.com/baraa-abdullatifs-projects/homeservicemarketplace-web/8xWyu8EWxbxLT7yVLKDvUrgJQL1g)
- [Latest ready staging Vercel deployment](https://vercel.com/baraa-abdullatifs-projects/hsm-staging-web/6mJ6j3SvenwyXFCzgXKcYzn2VPD5)
- [Public web](https://findservice.site/)
- [Production readiness](https://api.findservice.site/health/ready)
- [Staging readiness](https://api.staging.findservice.site/health/ready)
