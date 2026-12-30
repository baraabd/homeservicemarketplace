# Initial operator: administrator + technical role

Use this **out-of-band, owner-approved** bootstrap only for the first platform
administrator (or the existing sole administrator). It is not a public API, a
way to self-grant through the admin UI, a replacement for independent review,
or a routine staff-management command.

The account must already exist, be ACTIVE, enabled, undeleted, email-verified,
and unlocked. Both canonical live system roles must exist. The technical role
must have no direct permission mappings. Any other administrator membership,
including inactive accounts, blocks the operation; resolve that situation
through the normal reviewed role management process rather than removing users.

The tool changes only missing admin/technical memberships, in a single database
transaction. It preserves current marketplace roles and the existing password,
verification, account status and provider profile. Each new membership receives
a ROLE_ASSIGNED audit entry in the same transaction, attributed to the system
operator CLI, not an invented approving user. Existing sessions are revoked once
when roles change, and an unchanged retry performs no mutation. Email and
credentials are not printed in the summary or audit metadata. No OTP is sent.

## Coolify operator procedure

1. Confirm the intended environment/database and an owner-approved **existing**
   account. Open the Backend API container's terminal, not the PostgreSQL
   container. Do not copy DATABASE_URL or passwords into chat or shell history.
2. On the deployed image containing this command, preview (no writes):

   ```sh
   cd /app
   node node_modules/@homeservicemarketplace/database/dist/initial-operator-grant.js \
     --email operator@example.test
   ```

3. Review the exact returned user ID and planned roles. Replace the example
   email and USER_ID with the approved account and preview value. The following
   one-shot command **grants privileged access**; do not persist the approval
   variable in Coolify:

   ```sh
   ALLOW_INITIAL_OPERATOR_GRANT=true \
     node node_modules/@homeservicemarketplace/database/dist/initial-operator-grant.js \
     --email operator@example.test --apply --confirm-user-id USER_ID
   ```

   An equivalent workspace command after building the database package is
   `pnpm --filter @homeservicemarketplace/database grant:initial-operator`,
   using the same arguments and database environment. On any failure stop;
   do not bypass the guard by manually editing UserRole. No partial grant
   survives a transaction failure.

4. Sign in again through the normal administrator authentication method and
   OTP flow. Do not use the dedicated technical-only password route for a mixed
   administrator account.
5. Check the user directory for both roles and review ROLE_ASSIGNED audit entries
   for actorSystem `operator-cli:initial-operator`. Verify
   `/admin/technical-errors` and the normal administrator entry `/admin`.
   Confirm existing marketplace access is unchanged.

This is deliberately not invoked by migrations, an image startup command, CI,
or automatic deployment. Deployment alone never grants privileges.
