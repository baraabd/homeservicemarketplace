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
transaction. It preserves existing marketplace roles, verification, account status and
provider profiles. Each new membership receives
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

   From a built workspace, run `node packages/database/dist/initial-operator-grant.js`
   with the same arguments and database environment. No dependency manifest
   or startup hook is changed. On any failure stop;
   do not bypass the guard by manually editing UserRole. No partial grant
   survives a transaction failure.

4. Sign in again through the administrator OTP flow. A mixed administrator
   and technical account uses this same sign-in flow.
5. Check the user directory for both roles and review ROLE_ASSIGNED audit entries
   for actorSystem `operator-cli:initial-operator`. Verify
   `/admin/technical-errors` and the normal administrator entry `/admin`.
   Confirm existing marketplace access is unchanged.

This is deliberately not invoked by migrations, an image startup command, CI,
or automatic deployment. Deployment alone never grants privileges.

## Designate the primary administrator

Use this procedure for an **existing administrator**. If the account already
holds `admin`, skip the initial grant. A technical membership is optional.
Complete any operator-approved initial grants before applying the protection.

1. Sign in with OTP. Inspect the response to `GET /v1/auth/me` in the
   browser's Network panel. Confirm the verified contact and live `admin`
   membership. Copy only the internal `id`. The user-facing `publicCode`,
   email, phone number and order of account creation cannot identify the
   primary administrator to the API. Keep tokens and cookies private.
2. Set `PRIMARY_ADMIN_USER_ID` in the Coolify backend application's runtime
   environment. The Compose file passes the **same value** to the one-shot
   migrator and every API replica. Redeploy the backend stack. Outside
   Coolify, use the built migrator's `node dist/deploy.js` entrypoint.
   Running raw Prisma migrations alone creates the functions but leaves
   the identity unconfigured until the migrator has checked it.
3. Check for `primary-admin-protection` in the migration log. The first
   installation returns `installed` and creates one `PRIMARY_ADMIN_PROTECTED`
   audit event. It preserves current sessions and roles. A later deployment
   returns `protected` without changing the account. The application database
   user cannot invoke the installer.
4. Sign in again and check for `isPrimaryAdmin: true` in `/v1/auth/me`.
   Inspect the protected badge on the owner's own record. Open a different
   eligible account to check role controls. A second administrator's roles
   view is read-only. Protected target attempts on the role and status
   endpoints return 403 and record `PRIMARY_ADMIN_CHANGE_DENIED` after
   authentication and CSRF validation. The event excludes request bodies.
   Check denial tests on disposable accounts, never on a production owner.

An empty installation can start with a blank value. The migrator reports
`unconfigured` and primary-only operations remain unavailable. After the
first pin, a missing or different ID blocks deployment. Production and
staging APIs verify the database protection during startup. Restore the
correct configuration if a deployment reports a mismatch.

## Protection boundary

PostgreSQL triggers protect the user from deletion, suspension, administrative
lockout and existing role removal. They also reject indirect role renames,
archival, cascades and new memberships. The single exception permits normal
provider self-enrolment when eligible. Provider approval remains independent.
Temporary security locks, OTP, permission checks, dispute segregation and
payment approvals continue to apply. A technical-only account retains its
dedicated incident workspace. Dedicated staff accounts use staff management.

This protects application writes, including bulk writes with the runtime
database identity. Database owners and cluster administrators can change
database definitions. Restrict migrator access to reviewed deployment and
recovery jobs. Raw database refusals roll back the transaction. Only requests
handled by the administrative target guard create application denial events.

## Transfer, recovery and rollback

1. Obtain owner approval and independently verify the replacement's existing
   live `admin` membership, required permissions and successful OTP login.
   Confirm that the current database ID matches the recorded configuration.
   Preserve a current backup. Stop or drain all API replicas and workers
   before changing the designation.
2. In a reviewed migration session, call
   `public.install_primary_admin_guard(new_internal_id, previous_internal_id)`
   using two bound text parameters, in that order. This one privileged
   operation requires the exact previous ID. It refuses to create memberships.
   A successful transfer atomically replaces the protections, revokes sessions
   for both accounts and writes `PRIMARY_ADMIN_PROTECTED` with both IDs.
   Check the returned state `transferred`. A failed transaction preserves
   the prior protections. Use the same procedure when the old operator
   can no longer sign in.
3. Update the shared environment value and redeploy. Verify fresh OTP login
   on both accounts and the audit trail before reopening traffic. The old
   operator keeps any ordinary roles until a separate reviewed decision.
4. For an application rollback, retain the database guard and its matching
   configuration. Verify that the candidate release supports the current
   database schema and OTP-only sign-in. If a transfer itself must be undone,
   repeat the reviewed transfer in reverse, including session invalidation.
   Never remove triggers or edit memberships as a rollback shortcut.
