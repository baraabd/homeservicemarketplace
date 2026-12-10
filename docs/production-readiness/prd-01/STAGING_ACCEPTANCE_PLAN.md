# Concrete staging restoration and acceptance plan

Date: 10 December 2026

Scope: reuse the existing HSM staging resources; preserve data volumes, secrets and pending work.

Status: **HOSTED ACCEPTANCE BLOCKED; ALL SERVICES CURRENTLY OFFLINE**. Latest state and the storage preservation requirements supersede the restart assumptions below: see [the refreshed continuation](HOSTED_CONTINUATION_2026-12-10_1542Z.md) and [MinIO preservation/security plan](storage-recovery/MINIO_RECOVERY_PLAN.md). #261 is now merged; deployment still requires its separate push acceptance and the data/storage gates. Do not start a storage server on the sole retained volume before the preservation and security decisions are resolved.

Historical execution: **PARTIALLY EXECUTED**. The initial plan preceded final-source CI. Technical acceptance of #261 now passes; three scoped staging dependency redeploys were attempted. See [the recovery record](STAGING_RECOVERY_2026-12-10.md) for PostgreSQL/Redis retained-data startup, the unaccepted MinIO floating rebuild and native-backup refusal. The MinIO assumption below has been corrected from observed behavior. This plan does not certify a production release.

## 1. Exact target and existing capacity

- Railway project: `hsm-staging`, `df652344-efe8-4915-9156-411711e5d817`.
- Railway environment: `staging`, `621b44d1-dc9b-4946-8b5f-43096f41b74d`.
- API: `https://api.staging.findservice.site`.
- Web: `https://app.staging.findservice.site`.
- Vercel project: `hsm-staging-web`, `prj_mx6xrXRL5pvx3iD9XvAflKHnwi9B`.
- Vercel team: `team_LGL2uTTsmbGU72EMvonS1E5j`.
- Vercel custom-domain lookup confirms the web domain is verified, associated with this project and bound to `gitBranch=develop`. It points to the old READY deployment `dpl_6mJ6j3SvenwyXFCzgXKcYzn2VPD5`.
- Staging has no staged changes at inspection. Re-read before any operation. The production patch `d58872c9-51ad-42d3-973d-da7402b1296a` is outside this plan and must remain untouched.

### Restore operation versus purchase

The initial inspection found existing removed deployments with `canRedeploy=true` for all six dependencies below. A specified deployment ID scopes the redeploy to the existing service/environment, but it does **not** by itself prove binary reuse: the MinIO attempt rebuilt its Dockerfile against floating upstream inputs. Verify actual image/build provenance and resolved versions before treating any redeploy as immutable restoration. No new project, service, volume, domain or paid custom Vercel environment was created.

Ordinary compute/network usage resumes when services run. Account billing entitlement and remaining budget were not inspected, so this is not a promise of zero cost or guaranteed capacity.

For a future specifically approved compatible artifact, `railway_redeploy` can scope the existing target by deployment ID; the historical IDs below are not blanket restart instructions. `restart_service` restarts a running/crashed deployment in place; it is not the appropriate operation when no deployment is active. Do not call `create_deployment`: that tool creates a separate service.

## 2. First restore the existing dependency plane

These are exact inspection-derived IDs, not newly proposed resources.

| Order          | Service                        | Service ID                             | Historical deployment reference        |
| -------------- | ------------------------------ | -------------------------------------- | -------------------------------------- |
| A, independent | PostgreSQL                     | `7c573d29-b35b-401f-bc1e-3641690708ad` | `ebfe7319-8cb1-4b54-8ae0-c2a05e39b400` |
| A, independent | Redis                          | `6dfda9f7-7499-4b07-93f8-ab6f0b8cdd14` | `8c52450e-7ce8-47e9-bec0-9954aa80546b` |
| A, independent | MinIO object-store             | `134cd0ae-9a69-476b-a41a-2c809929989c` | `3290b2ec-0777-4380-9b73-60a1988a123f` |
| A, independent | ClamAV                         | `17f27114-1cda-4b78-acc6-beac2e4c4582` | `2f39fb96-6682-40ea-8754-5a0d7466e6e7` |
| A, independent | TLS test-mail                  | `5db27914-da3a-4e65-9b79-2162069bf6db` | `f01c6ebb-df5e-4675-a8c7-8c806be2dea8` |
| B, after MinIO | Storage TLS proxy staging-edge | `f18eb198-5d89-4fd2-830d-499dd6f1bd7c` | `e02a67ba-979f-4316-a3b0-af6571784f51` |

For any further authorized call, supply the project and environment above and the exact service/deployment identity, then inspect terminal status and bounded logs. **Do not repeat the MinIO redeploy from this historical table.** Its Dockerfile uses `golang:latest` and `minio@latest`; an approved immutable artifact is required. PostgreSQL and Redis previously started on retained data but are now REMOVED after the 15:15Z coordinated shutdown. Preserve that historical startup evidence and verify any new restoration separately. The MinIO stop objective is observed satisfied; artifact security, preservation and copy-restore remain open.

Retain these volumes at their existing paths:

| Volume            | ID                                     | Mount                      |
| ----------------- | -------------------------------------- | -------------------------- |
| PostgreSQL        | `6a981a44-f9e8-4179-8ac0-24f05a2c71b4` | `/var/lib/postgresql/data` |
| Redis             | `d8328020-7923-42fb-8d1e-297d3c182536` | `/data`                    |
| MinIO             | `63475326-bad5-4f9f-b413-bf5d38fb8555` | `/data`                    |
| ClamAV signatures | `e71acff6-bc8a-441d-8a85-107aff5958da` | `/var/lib/clamav`          |

PostgreSQL and Redis currently keep their TLS certificate/key material on their existing volumes. Preserve it and validate it against the configured CA trust; do not generate replacement identities merely to silence a trust failure. The mail service and storage proxy use existing environment-supplied certificate material.

The storage proxy's command generates its Nginx config from `HSM_NGINX_CONFIG` and TLS fields; it is part of the existing secure MinIO path. MinIO itself starts at port 9000. Restoring the object-store without its TLS proxy does not satisfy the API's HTTPS S3 contract.

### Do not start bootstrap jobs indiscriminately

- `db-bootstrap` (`453ca69d-635b-4416-99d2-4fb7e0d1957a`) creates roles and rewrites grants. On a retained database, first verify existing roles, memberships and permissions. Rerun only if a concrete deficiency is identified and the exact correction is reviewed.
- `storage-bootstrap` (`00a23e08-db24-4d4d-9fd2-4565d8d32fbc`) changes bucket versioning/privacy, markers, a MinIO user and its policy. First read existing marker identities and policies. Do not reapply it as an automatic restoration shortcut.
- `migrate` is a one-shot release job, not an always-on server. It must run from the accepted candidate, after dependency and backup checks.

The steady-state target is seven serving services (the six dependencies above plus API), with one-shot jobs recording successful completion. It is not “all ten services continuously Online.”

## 3. Resolve the real version/evidence mismatch without downgrading data

Current checkout workflow inspection found 25 database/cache image references across `ci.yml`, `auth-lifecycle.yml`, `r26-security.yml` and `startup-performance.yml`. The unique CI images are:

- `postgres:16-alpine`
- `redis:7-alpine`

The actual retained staging configuration uses:

- `ghcr.io/railwayapp-templates/postgres-ssl:18`
- `redis:8.2`

The runtime contract requires secure PostgreSQL/Redis behavior, but current CI is not evidence that the final candidate passed on these hosted major versions. Preserve the actual retained versions. **Do not attach a PostgreSQL 18 data volume to PostgreSQL 16 or downgrade Redis's persisted format to make the versions match CI.**

Before acceptance, run the candidate's migration compatibility, DB constraints/role-denial, queue/outbox, cache/throttle and realtime checks against a disposable PostgreSQL 18 / Redis 8.2 environment, or gather equivalent isolated hosted evidence under the current version contract. Existing CI 16/7 coverage remains required. This is a compatibility-proof gap, not an established incompatibility.

## 4. Establish a fresh data and configuration baseline

After dependency startup, before new migrations:

1. Verify the actual server versions, TLS certificate validation and application/migrator role separation.
2. Read migration history, checksums and failed/pending status. Preserve existing rows and source identities.
3. Produce a restorable backup or identify an existing verified external backup. Native backup schedules were absent at inspection. The later staging manual-backup request was explicitly refused because the workspace is not Pro, with no backup created. Do not retry that unchanged entitlement failure or assume a plan upgrade; establish an authorized external backup mechanism or owner-selected entitlement. Do not claim a backup merely because a volume exists.
4. Use the existing storage doctor with the exact API process configuration to read public/restricted/portfolio-staging root identities. It is read-only and does not create markers.
5. Verify the CA chain, S3 namespace separation and scanner readiness. Confirm both roles can connect with their appropriate authority and runtime cannot write migration history or run DDL/TRUNCATE.
6. Reconcile all configuration through the runtime schema and strict `--release` preflight. Existing setting names do not prove their values.

Known historical migration evidence is now more specific: staging deployment `28bc715d-8a71-4eec-a272-13fa05c3a529`, source `develop@9f9ed0acb5374312d31fd8d889475e198b605b53`, ran at 9 December 05:59 UTC. Its logs reported 86 migrations, applied nine missing migrations, “All migrations have been successfully applied,” and successful post-migration privilege SQL. Those nine covered OTP identity/audit/contact, work-area review, city/currency/index, profile corrections, support service desk and adaptive intake.

This was a successful historical migration execution, not a current DB readback. The API/web remained at `b95e6b9d…` before shutdown. Do not roll the schema backwards to that application release.

## 5. Release ordering for the repaired PR #261

Replace `ACCEPTED_FULL_SHA` only after repaired-head acceptance and the intended branch merge/push acceptance are complete. A SHA in a PR description alone is not release acceptance.

### 5.1 Migrate once using the existing migrate service

Existing service: `7488e1b5-7dc9-4ded-ab45-457fa2aed3be`.

The inspected candidate contains 88 migrations, adding:

- `20261207113000_request_intake_work_items`
- `20261207114000_expand_service_catalog`

The existing Railway migration service uses a raw `prisma migrate deploy` followed by privilege-restriction SQL. The repository's canonical `packages/database/src/deploy.ts` also initializes application access references, without invoking the development seed.

Before executing the candidate, review the existing migration build/start commands against that entry. A concrete existing-service configuration is to generate and build the database package, run its built `dist/deploy.js` entry using the existing migrator identity and CA setup, then preserve the existing post-migration revocations. This proposed configuration has not been executed in this audit. If keeping the raw migration path, separately prove canonical access references already exist and are not conflicting; do not silently omit this prerequisite.

Stage the migrate source to `ACCEPTED_FULL_SHA` only in the staging environment. Railway's `connect_service_source` supports `repo`, `branch`, `commitSha`, `staged:true` and explicit `environmentId`. Inspect the pending patch before committing. Do not stage the API at the same time: `accept_deploy` applies all changes in the environment, which would defeat migration-before-API ordering.

Require successful completion, 88 migration identities/checksums matching the accepted source, access-reference validity and role-denial checks. Stop on failure; no reset, destructive seed or automatic rollback.

### 5.2 Deploy the API from the same accepted source

Existing Railway resource UUID: `9551b8a9-32b6-440c-8700-e9c6f2731f73`.
This identifies the existing application service; it is not a credential.

Keep repository root build context and `apps/api/Dockerfile`. Keep the existing staging environment-ID assertion, CA setup and `node deploy/check-runtime.cjs /app --release` preflight. Bind build/runtime source metadata to the actual accepted artifact; do not claim identity solely by changing an environment variable.

Stage and inspect this service's source/configuration after migrations pass, then deploy. Require:

- `/health/live` and `/health/ready` success.
- Live source identity equal to accepted candidate.
- `GET /v1/auth/session` has the new expected anonymous-session contract.
- CORS/cookies match `https://app.staging.findservice.site`.
- API `AUTH_COOKIE_PREFIX` and web `VITE_AUTH_COOKIE_PREFIX` both match the accepted staging namespace `hsm_staging`.
- Storage doctor proves the retained namespaces, and the scan/outbox/mail dispatcher configuration passes the release contract.

Do not reuse the old API build to claim PR #261 acceptance.

### 5.3 Deploy web only after the new API is healthy

Use the existing Vercel staging project, Preview/develop target and already verified custom domain. No paid Custom Environment is needed.

Current CD uses **`HSM_STAGING_CD_ENABLED` and `HSM_PRODUCTION_CD_ENABLED`**, not merely the legacy `HSM_CD_ENABLED`. It also requires the environment-scoped `VERCEL_TOKEN` secret and `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `HSM_WEB_ORIGIN`, `HSM_API_ORIGIN` and `HSM_COOKIE_DOMAIN` variables. The later authenticated Actions UI inspection displayed no repository/environment variables or secrets; both current CD enable flags were absent. See the release-controls section of the applied-protection record. No settings were added or enabled.

The current workflow enforces same-source API readiness, exact current-branch evidence and explicit public build flags. Native Git deployment is intentionally disabled by `apps/web/vercel.json`; canceled native attempts are not by themselves a functional code failure.

Build and serve the web artifact from the accepted source, with API origin `https://api.staging.findservice.site` (without `/v1`). Validate metadata/CSP/deep links and custom-domain binding. Use an existing authenticated staging browser session or properly scoped automation access for Vercel deployment protection; do not remove protection to make acceptance easy.

## 6. Specific missing inputs for real acceptance

| Input                         | Observation                                                                                                                 | Required next input/action                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Staging WhatsApp sender       | No `WHATSAPP_PROVIDER`, `GREEN_API_*` or Meta transport credential names in staging API inventory; provider default is Meta | Configure an approved staging sender through the secret store. For Green API: explicit `WHATSAPP_PROVIDER=greenapi`, `GREEN_API_URL`, `GREEN_API_ID_INSTANCE`, `GREEN_API_TOKEN`; WABA instances also need their approved `GREEN_API_AUTH_TEMPLATE_ID`. Do not copy production credentials without an approved reuse decision. |
| Authorized OTP recipient(s)   | This task did not select or send to a number                                                                                | Use designated synthetic/test accounts and authorized phone numbers for seeker/provider/admin, then confirm receipt and login, not merely provider acceptance.                                                                                                                                                                 |
| Live AI account/model         | Both environments lack `OPENAI_API_KEY` and `OPENAI_MODEL`                                                                  | Supply an existing approved server-side key and accessible model through the secret store. The code defaults AI enabled but returns guided `not_configured` when either field is absent. A successful guided flow does not certify live AI.                                                                                    |
| AI usage scope                | No live provider request was executed in this read-only audit                                                               | Establish the accepted test budget/model and run bounded Arabic/English acceptance; do not create an account or buy credits as an incidental action.                                                                                                                                                                           |
| Staging reviewer/inbox access | Mailpit UI auth names and Vercel protection exist                                                                           | Use authorized operator access or an existing secret-store integration; do not paste credentials into chat or reports.                                                                                                                                                                                                         |
| Backup/restore evidence       | No restore was executed                                                                                                     | Identify a restorable pre-migration backup and a safe isolated restore target. Existing local disposable infrastructure can serve a rehearsal if available; do not use the shared DB for a destructive rehearsal.                                                                                                              |
| Accepted source               | Final-head technical acceptance passed; protection is active and #261 is merged at 1a06dd7d                                 | Separate push/release evidence and hosted prerequisites must pass for the merged candidate, then bind migrator/API/web to that accepted source.                                                                                                                                                                                |

Ordinary configuration preflight does not require a live AI provider, and absence of `REQUEST_INTAKE_AI_ENABLED` alone is not an error: its default is true. Do not weaken WhatsApp-only requirements by silently selecting email just to get a passing hosted journey.

## 7. Governance closure and remaining connector boundary

The initial [governance capture](governance-evidence.json) recorded an unprotected branch and administrative REST403. That historical state is superseded by [applied protection](protection-applied-2026-12-10.json) and the [normal merge receipt](pr261-merge-receipt.json).

An authenticated owner settings session created classic rule 87688379 using the existing K01 thirteen-context request. Reopening the saved rule confirmed PR/strict-current-base/conversation requirements, stale-approval dismissal, administrator enforcement and blocked force-push/deletion. The branch API now independently confirms protection and all 13 publisher-bound checks: 12 GitHub Actions contexts (15368), and official CodeQL (57789). The single-owner review count is zero under the existing policy; no self-review or bypass was used.

The GitHub connector still lacks administration-write capabilities and its protection-detail endpoint returns 403. That connector limitation is not a current claim that protection is absent. No synthetic administrative REST payload or REST-specific verifier PASS was produced. The owner UI and actual branch response are recorded separately.

Normal integration completed 17:28:38Z at 1a06dd7d3a8c3870ed6bcfddad72160bc31e19e8 after fresh exact-head acceptance. GitHub Actions configuration was inspected in the UI and remains unconfigured for automatic Vercel release. Any future secret/variable setup or dispatch must use an authorized supported mechanism and preserve existing security. Technical push acceptance and hosted release acceptance remain separate gates.

## 8. Acceptance exit record

Do not mark hosted acceptance complete until one packet contains the actual candidate SHA, migration state, API/web artifact identities, dependency versions, the expected seven running services, source/readiness/CORS evidence, authorized OTP receipt, real image bytes and private-storage denials, live Arabic/English AI acceptance, cross-role job/booking/support journeys, and backup restoration/alert delivery evidence.

The repaired code may be technically accepted before this hosted packet exists. In that case record repository acceptance and hosted acceptance separately, with the specific missing fields above.

## Evidence references

- Existing snapshot: `HOSTED_READINESS_2026-12-10.md` and `hosted-readiness-2026-12-10.json`.
- Planning reads: `staging-plan-evidence.json` (service configs/history, migration log messages, verified web alias/domain, CI version summary).
- Repository sources: `.github/workflows/ci.yml`, `.github/workflows/cd-vercel.yml`, `.github/scripts/pr-acceptance.mjs`, `.github/scripts/cd-evidence.mjs`, `apps/api/Dockerfile`, `apps/api/src/config/env.schema.ts`, `apps/api/src/config/runtime-policy.ts`, `packages/database/src/deploy.ts`, `infra/production/STAGING.md`, `docs/deployment/VERCEL_CD.md`, `docs/deployment/COOKIE_ENVIRONMENT_ISOLATION.md`, `docs/production-readiness/MERGE_POLICY.md`, `docs/production-readiness/r01/ACCEPTANCE.md`.
