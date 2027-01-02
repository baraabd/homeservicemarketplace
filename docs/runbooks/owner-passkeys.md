# Primary administrator passkeys

[دليل التفعيل للمدير الرئيسي](OWNER_PASSKEY_AR.md)

## Rollout and first use

1. Confirm the [protected owner](initial-operator-bootstrap.md) is in place and the API's
   `FRONTEND_URL` matches the HTTPS origin used to open the admin website. Use one canonical
   hostname. Verify a recent recoverable database backup before rollout.
2. Apply `20270102001500_owner_passkeys` with the API release, then deploy the matching web
   build. Confirm readiness and both release identifiers. Sensitive writes by the primary
   administrator are blocked from the API rollout until enrollment in staging and production.
   A disposable development instance only enforces decisions after the first key is added.
3. The owner signs out, signs in with a fresh OTP in a trusted web browser and opens
   `/admin/team#owner-passkeys`. Complete enrollment within ten minutes of sign-in, before
   session rotation. A refreshed session cannot bootstrap enrollment. Enter a recognizable
   device name, select **Add passkey**, then **Create passkey** and verify on the device.
   First enrollment trusts that fresh sign-in. Complete it promptly.
4. Register a separate backup authenticator while the first is available. Adding another
   key or removing one requires a registered key. Up to five keys are supported. The last
   one cannot be removed through the application. Check the names and latest use times.
   Never enroll an operator's device for the owner.

## Scope and evidence

Normal OTP sign-in, reading pages and signing out remain available. The API classifies
primary administrator writes using Nest route metadata. See
[the decision policy](../../apps/api/src/modules/owner-passkeys/decision-policy.ts)
for the exact routes and exceptions. Examples include assigning roles, inviting staff,
financial approvals, dispute decisions, publishing and changing verified contact details.
Existing authorization and CSRF checks still apply. New sensitive routes with other
transport types need explicit client support and a coverage test before release.

The browser requests user verification for each decision. A two-minute challenge is
bound to the session and registered key set. After verification the client gets one
45-second approval for the original request, including the target, body and concurrency
headers. A changed request or expired approval requires starting over. Check the outcome
before retrying a network failure. An authorization event alone does not establish that
the business operation succeeded.

Review `OWNER_PASSKEY_REGISTERED`, `OWNER_PASSKEY_VERIFIED`, `OWNER_DECISION_AUTHORIZED`,
`OWNER_PASSKEY_REMOVED` and `OWNER_PASSKEY_DENIED` in the audit trail. Keep challenge data,
assertions and approval headers out of logs and tickets. The database holds public
credential material, usage metadata and temporary challenge state. The device handles
local verification. The existing TOTP status is independent of this feature.

## Release verification

Confirm the deployable merge has the exact tree of the checked PR head when reusing the
PR security verdict. If develop moves before merge, synchronize and rerun checks. Do not
substitute a different tree or relax the evidence policy. Verify the release manifest
points at the accepted develop commit before deploying. Run
`node infra/bamrak/release/verify-live.cjs <sourceSha>` after both services are healthy.
Confirm the protected owner state and enrollment status without registering a test
credential in production.

## Loss and recovery

With a working backup key, register a replacement and remove the lost key. Investigate
unknown keys or decisions as security incidents. If all authenticators are lost, preserve
audit evidence and escalate to the verified owner and database custodian for independent
identity checks and a reviewed recovery decision. There is no OTP-only reset. If an
ownership transfer is authorized, follow the controlled transfer procedure in the
[operator runbook](initial-operator-bootstrap.md) and enroll the new owner separately.

Prefer a forward fix. Keep protected writes unavailable during any emergency rollback to a
version without enforcement. Preserve the additive tables and audit events. Do not clear
keys, disable the production environment or change the pinned owner to unblock a decision.
