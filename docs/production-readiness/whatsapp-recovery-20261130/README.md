# WhatsApp delivery recovery and production origin

Date: 2026-11-30. Scope: **Mode A — integration and bug fix**.

This record covers the source changes and local verification for this repair.
At the start of verification, production was at `c635310` and merged PR #246
was on `develop` at `b4413c8`. **Neither revision contains this repair.** A merged
PR or successful local check does not establish that the repair is deployed or
that a WhatsApp message reached its recipient. The release/PR record must identify
the actual deployed revision and its checks.

## Findings and changes

| Finding supported by the code                                                                                                                                                                                                                               | Repair and evidence                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phone login previously required an already verified, active account. An abandoned initial signup therefore received an opaque challenge response without creating an OTP or delivery intent.                                                                | [Authentication service](../../../apps/api/src/modules/iam/authentication/services/authentication.service.ts) now resumes only an eligible initial phone signup. The stored purpose remains `REGISTRATION_OTP`, while the public response and prelookup KDF retain the normal `wa_login_` behavior.                                                                                  |
| Separate registration and login delivery counts would allow switching routes to bypass a recipient ceiling.                                                                                                                                                 | [Durable mail](../../../apps/api/src/infrastructure/mail/durable-mail.service.ts) and its [repository](../../../apps/api/src/infrastructure/mail/email-delivery.repository.ts) share **6 sends per recipient in 15 minutes** across WhatsApp registration, login and resends. Suppression rolls back token replacement/rotation, preserving the earlier code and attempt counter.    |
| A Vercel deployment hostname is a different browser origin from the production custom domain. A failed configuration fetch can show unavailable sign-in even when the same API is configured; this alone does not establish different application versions. | The [build input validator](../../../scripts/deploy/production-web-origin.mjs) derives the canonical origin from trusted production release inputs. The [web entry](../../../apps/web/src/main.tsx) redirects production `*.vercel.app` visits before application/auth requests, retaining path, query and fragment. Local, staging and Preview builds do not inherit this redirect. |
| A background configuration refetch failure needed an explicit recovery action without discarding a challenge already issued.                                                                                                                                | [Configuration gate](../../../apps/web/src/app/components/auth/AuthConfigurationGate.tsx), [connection notice](../../../apps/web/src/app/components/auth/AuthChannelNotice.tsx) and shared auth screens retain the mounted OTP form and provide retry feedback. Initial requests still require confirmed policy and readiness.                                                       |
| Provider acceptance IDs were discarded, preventing an accepted send from being correlated with its later provider status.                                                                                                                                   | GREEN-API and Meta transports now return validated acceptance receipts. Durable delivery logs the provider/message ID with `deliveryConfirmed: false`. **Queue acceptance is not delivery confirmation.**                                                                                                                                                                            |
| The deployed API image lacked a bounded operator diagnostic for account eligibility and provider status.                                                                                                                                                    | The [explicit diagnostic](../../../infra/production/whatsapp-diagnostic.cjs) is packaged in the API image. It uses a PostgreSQL read-only transaction, returns bounded sanitized state, and optionally checks GREEN-API status. It creates no public route, sends no message and does not alter accounts or provider settings.                                                       |

Phone signup recovery requires `PENDING_VERIFICATION`, an active/nondeleted/
unlocked account, the matching unverified phone, no email identity or verified
contact, one unarchived `customer` role, and original `SIGNUP` acceptance of both
terms and privacy. The account lock protects eligibility checks during issue,
resend and verification. A successful OTP proof activates the account and creates
its session atomically. Passwords, names, roles and original legal acceptance are
preserved. Seeded, privileged, mixed-identity and otherwise ineligible accounts
remain outside this recovery path.

## Local verification

Checks used **Node 24.21.0 and pnpm 10.32.1**. Real database runs used disposable
PostgreSQL **16.16**, with all **80 existing migrations** applied; no production
database was used for these tests.

| Scope                                                                                                                    | Observed result                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication, OTP, legal acceptance and durable-mail unit suites                                                       | **278/278 passed**, four suites.                                                                                                                                                                        |
| [Passwordless WhatsApp integration](../../../apps/api/test/integration/passwordless-whatsapp-login.integration.spec.ts)  | **40/40 passed** against real PostgreSQL, including 12 new recovery cases.                                                                                                                              |
| Auth-channel, WhatsApp OTP, canonical-origin and root auth-language web suites                                           | **95/95 passed**, four files.                                                                                                                                                                           |
| `production-web-origin.test.mjs` and `vercel-release.test.mjs`                                                           | **55/55 passed**.                                                                                                                                                                                       |
| Executed emitted production web entry                                                                                    | **4/4 passed**: three deployment-host route/redirect cases and one canonical-origin bootstrap-failure/retry case. These were Node module-VM checks of the actual built entry, not visual browser tests. |
| Operator diagnostic unit tests                                                                                           | **17/17 passed**.                                                                                                                                                                                       |
| [Operator diagnostic PostgreSQL integration](../../../apps/api/test/integration/whatsapp-diagnostic.integration.spec.ts) | **4/4 passed**, including PostgreSQL rejection of an attempted write and before/after state preservation.                                                                                               |
| API `tsc --noEmit` and Nest build; web `tsc -b`; production Vite build                                                   | **Passed**. Production build used the configured custom web/API origins and production release inputs.                                                                                                  |
| Scoped ESLint, Prettier and whitespace checks                                                                            | **Passed**.                                                                                                                                                                                             |
| Additional admin-restoration integration with PostgreSQL and Redis                                                       | **2/2 passed** against real PostgreSQL and Redis 7.2.7 after the existing access-reference initializer; both PATCH and legacy restore routes preserve OTP proof.                                        |

Provider transport and durable-mail verification also passed **114/114 tests** across three suites; the durable-mail suite overlaps the 278-test unit run above, so these counts must not be added as unique tests.

The recovery integration exercises real HTTP registration, abandoned verification,
phone login, resend, wrong/old/replayed code rejection and exactly one successful
session. It also covers restricted eligibility, role changes after issuance,
concurrent recipient-budget enforcement, suppression rollback, and suspension
committed while issuance waits for the account lock.

**Evidence limits:** WhatsApp provider traffic was mocked in these local tests.
They prove application behavior and database transactions, not delivery to a real
phone. `whatsappAvailable`, HTTP success, an outbox `ACCEPTED` row, or an acceptance
ID individually do not prove delivery. Provider confirmation requires the same
outgoing message ID and recipient with `delivered`/`read`, or an actual handset
receipt. No production delivery success or new visual-browser pass is asserted
here.

## Rollout and acceptance

1. Run required CI on the exact release revision and use the existing governed
   deployment process. Record the API and web revision/build identity separately;
   do not infer rollout from the merge event.
2. Deploy the API repair before the web artifact. **No schema migration or data
   backfill is introduced.** Keep the existing authentication policy, provider
   credentials, TLS, CORS and cookie protections. Do not manually activate an
   account, grant roles, or manufacture legal acceptance to make a test pass.
3. Build production web with the approved `HSM_WEB_ORIGIN` and API origin. Verify
   the custom domain can read `/v1/auth/config`, and that the new deployment URL
   reaches that domain before auth requests while retaining its route/query/hash.
   Verify Preview independently. Immutable older deployment URLs are unchanged
   by this code; any correction to an old hostname needs its own reviewed,
   hostname-specific redirect without a loop. See [Vercel deployment guidance](../../deployment/VERCEL_CD.md).
4. For an authorized test recipient, request one code through the normal UI,
   correlate the provider acceptance, confirm actual receipt, and complete OTP
   verification. Check wrong/reused-code rejection and the resulting session.
   Investigate bounded diagnostic output if delivery or eligibility fails instead
   of repeatedly requesting codes. Follow the [WhatsApp operator guide](../../development/whatsapp-otp.md).

## Rollback

Restore the previous approved API/web artifacts through the existing deployment
process and recheck their build identities, custom-domain configuration and cookie
flow. Restore any separately changed hostname redirect from its recorded prior
configuration. No database rollback, account edit or consent deletion is needed.

An older API does not understand the new registration proof inside `wa_login_`;
in-flight recovery challenges may be rejected after rollback, and the abandoned
signup limitation returns. Let those challenges expire and use the older supported
registration flow. Retain delivery/audit history and do not bypass OTP proof or
recipient limits.
