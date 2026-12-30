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

   From a built workspace, run `node packages/database/dist/initial-operator-grant.js`
   with the same arguments and database environment. No dependency manifest
   or startup hook is changed. On any failure stop;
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

## Designate the primary administrator

The initial grant establishes memberships only. The API separately accepts
one existing administrator's immutable `User.id` as `PRIMARY_ADMIN_USER_ID`.
The value is never assigned by signup, order of creation, email, the number
of administrators, a technical membership or a browser request.

1. Verify the intended operator independently. Sign in normally with OTP and
   check the account and `id` returned by `GET /v1/auth/me` in the browser's
   Network panel. For a sole initial operator the read-only preview above
   also returns the ID. Do not copy cookies, tokens or passwords.
2. Before rolling out this version, set `PRIMARY_ADMIN_USER_ID` in the Coolify
   **API** environment to that exact ID. Use the same ID across replicas.
   Restart the API, sign in again and check for `isPrimaryAdmin: true` on
   the authenticated session. A blank or missing value disables all
   administrative membership changes, access reviews and technical team
   management. A list or an email fails configuration validation.
3. In **Users**, open another eligible, verified account. Check the available
   actions and confirmation, including the target identity. Admin access
   requires the applicant's request followed by the primary administrator's
   decision. Technical-only responders stay in **Settings → Technical team**.
   A secondary administrator must see read-only roles, and direct writes
   must return 403. Confirm that the affected user must sign in again and
   that the audit log records the actor, target and action.
4. To transfer or recover control, first verify the replacement's existing
   live admin membership, required permissions and ability to sign in on the
   current channel. Revoke active sessions of the old and new operators.
   Drain the old API replicas before serving traffic with the new ID. Verify
   both accounts as above. If the designated account is inaccessible, use
   the same out-of-band procedure. Do not turn another account into an
   administrator by editing the role table.

The primary designation preserves permission checks, OTP, self-edit
restrictions, the last usable role and the last active administrator. It
does not bypass provider verification, dispute separation or payment
approvals. Once configured, only the primary can change the global sign-in
channel, and only to a channel they have verified. The user directory
cannot suspend, lock or restore the designated account.
