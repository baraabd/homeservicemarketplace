# Store review accounts and screenshots

The review service runs an isolated copy of the real API and UI with a synthetic Damascus marketplace. The accounts persist in PostgreSQL across restarts. The separate test executable in `apps/api/test/store-review` is the only entry point that installs the review login provider. Never install it in a production or staging service. A normal app build cannot select this provider by URL parameter, header, feature flag or email.

## Reviewer instructions

Give each reviewer the **review build** pointing at the dedicated review API. In the private app access fields for the relevant store, supply the matching email, password and six-digit verification code from the operator's secret vault. Keep these out of the app bundle, repository, support tickets and screenshots.

| Sign in with email                       | Try this journey                                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `customer@store-review.example.test`     | Browse services, open the scheduled plumbing job in Bookings and message the technician. Another request has a 35,000 SYP quotation. |
| `professional@store-review.example.test` | Open the professional workspace and My offers. View the accepted 50,000 SYP job, reply to chat or open the pending bid.              |

Enter the supplied code on the normal verification screen. No mailbox, personal phone or SMS is needed. The password and code stay valid until rotation or revocation. Each successful login consumes its challenge. Fresh challenges and resends for the same account accept the same review code. Failed attempts, challenge expiry, session expiry and lockouts still apply.

The approved professional has a local work grant, no identity-verification claim and no paid subscription. The scheduled job occupies a free-plan slot. Finish it before bidding on another open request. Changes, completed jobs and deletions persist, so reserve destructive journeys for a separate disposable instance. Use synthetic data only. Real deliveries, charges, push and outbound communications are unavailable here.

## Operator setup

1. Use a dedicated machine or isolated network namespace with persistent encrypted volumes, independent signing keys and no access to production data or services. Deny outbound network access from the API. Provide a private restricted-media directory, a dedicated Redis instance and an empty PostgreSQL cluster on loopback with non-default ports. Use password authentication and an unprivileged database owner. For example, from a local database administration session on this **new cluster** run

   ```sh
   createuser -h 127.0.0.1 -p 55458 --no-superuser --no-createdb --no-createrole --pwprompt hsm_store_review
   createdb -h 127.0.0.1 -p 55458 --owner=hsm_store_review hsm_store_review
   ```

2. Use a clean checkout without application `.env` files, a private shell with tracing off, and the repository's Node and pnpm versions. Compile separately from the release API.

   ```sh
   set -eu
   set +x
   umask 077
   pnpm install --frozen-lockfile
   pnpm --filter @homeservicemarketplace/database generate
   pnpm --filter @homeservicemarketplace/database build
   pnpm --filter @homeservicemarketplace/api exec tsc -p test/store-review/tsconfig.json
   review=apps/api/node_modules/.cache/store-review/test/store-review/cli.js
   ```

3. Inject the following secrets using a secret manager. Never print them or pass values on a command line.

   | Variable                                                               | Required value                                                                                                       |
   | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
   | `DATABASE_URL`                                                         | `postgresql://hsm_store_review:<encoded-password>@127.0.0.1:55458/hsm_store_review` with no query or fragment        |
   | `JWT_ACCESS_SECRET`                                                    | Independent cryptographically random signing secret of at least 32 characters                                        |
   | `STORE_REVIEW_CODE_KEY`                                                | Separate 32 random bytes, standard Base64 encoded. Persist alongside the database backup in separate secure custody. |
   | `STORE_REVIEW_CUSTOMER_PASSWORD`, `STORE_REVIEW_PROFESSIONAL_PASSWORD` | Two distinct randomly generated passwords of 20–128 printable ASCII characters without spaces                        |
   | `STORE_REVIEW_CUSTOMER_CODE`, `STORE_REVIEW_PROFESSIONAL_CODE`         | Two distinct independently generated six-digit strings                                                               |

4. Set nonsecret configuration. Replace the illustrative frontend origin and private path with your dedicated values. For local screenshots only set `FRONTEND_URL=http://127.0.0.1:5173` and `COOKIE_SECURE=false` instead. Leave `CORS_ORIGINS`, `COOKIE_DOMAIN`, `REDIS_URL`, telemetry and all external service credentials unset, including store integrations.

   ```sh
   export NODE_ENV=test APP_ENV=test STORE_REVIEW_ONLY=isolated
   export REDIS_HOST=127.0.0.1 REDIS_PORT=6388 PORT=4000
   export FRONTEND_URL=https://review.example.test COOKIE_SECURE=true COOKIE_SAMESITE=lax
   export STORAGE_DRIVER=local RESTRICTED_STORAGE_DIR=/srv/isolated-review/private
   export WORK_ACCESS_ENFORCED=true REALTIME_SOCKET_IO=true LOG_LEVEL=error
   export OUTBOX_WORKER_ENABLED=false EVIDENCE_SCAN_WORKER_ENABLED=false
   export VERIFICATION_EXPIRY_WORKER_ENABLED=false PUBLIC_MEDIA_CLEANUP_WORKER_ENABLED=false
   export MONGODB_ENABLED=false

   node "$review" check
   pnpm --filter @homeservicemarketplace/database exec prisma migrate deploy
   node "$review" provision
   unset STORE_REVIEW_CUSTOMER_PASSWORD STORE_REVIEW_PROFESSIONAL_PASSWORD
   unset STORE_REVIEW_CUSTOMER_CODE STORE_REVIEW_PROFESSIONAL_CODE
   node "$review" serve
   ```

5. The process binds only to `127.0.0.1`. Serve the review build through a dedicated HTTPS gateway on the same site, forwarding API and socket traffic to that listener. Configure the build's API endpoint for this instance. Allow no external database or Redis access. HTTP CORS accepts the exact configured frontend and the two native origins `capacitor://localhost` and `https://localhost`. Test sign-in on the actual review build before submitting private instructions.

## Lifecycle and isolation

- `check` verifies the database name, user and privileges. Stop on failure. Use no general development seeds or production deploy scripts. Initial provisioning populates only access reference data, the service catalog, two identities and the sample journeys. Provisioning again validates the existing instance and preserves its history.
- The API uses normal password hashing and verification. Only the two exact active identities, with the expected roles and verified email, can receive login challenges here. The test provider decrypts a per-account AES-GCM envelope to prepare the challenge through the ordinary issuance API. The mail transport discards delivery. The running service needs the sealing key and signing secret, never the cleartext operator credentials.
- To rotate, stop the server, inject four fresh credential values and run `node "$review" rotate`. This replaces both pairs atomically and invalidates outstanding challenges, sessions and device registrations. Remove those four variables before restarting. Update both stores' private access fields. Preserve the sealing key between restarts.
- To retire, stop the server and run `node "$review" revoke`. This disables both accounts, removes their password hashes and encrypted codes, revokes sessions and the work grant, and prevents reseeding. Revocation also works after loss of the sealing key. Retire the volumes and remaining secrets under your retention policy. For a fresh review after revocation or account deletion, start from a new empty isolated cluster.

## Verification

Run the HTTP exercise against a **second empty migrated** review database and dedicated Redis, using the same isolation settings and no running server. It generates test-only credentials in memory, signs in both actors, verifies access, challenges, lockout, CORS, messaging and repeat provisioning, then rotates and revokes the fixture. It refuses to overwrite a provisioned instance.

```sh
pnpm --filter @homeservicemarketplace/api exec jest --runInBand test/store-review/isolation.spec.ts
STORE_REVIEW_VERIFY=empty-test-only node "$(dirname "$review")/verify.js"
```

## Screenshot provenance

The [four PNGs](./screenshots/) are unedited Arabic RTL captures of the release web build in Chromium mobile emulation at 430 × 932 CSS pixels, 3× scale (1290 × 2796). They show customer services, booking progress, professional bids and the expanded privacy guide. The names and booking reference belong to the synthetic fixture. These are browser renders without device frames or native status bars. They do not establish device certification.

Reproduce from the repository root with a fresh local fixture running on port 4000, Playwright Chromium installed and no real customer data. Build and preview in a separate clean shell without operator secrets.

```sh
VITE_API_URL=http://127.0.0.1:4000 VITE_REALTIME_SOCKET_IO=true pnpm --filter @homeservicemarketplace/web exec vite build
pnpm --filter @homeservicemarketplace/web exec vite preview --host 127.0.0.1 --port 5173 --strictPort
```

In another private shell inject only the four local fixture credentials and run `STORE_REVIEW_ONLY=isolated node docs/store-review/capture.mjs`. The script signs in through the real forms and writes PNGs directly to [screenshots](./screenshots/). It records no login screenshots, traces, video or browser state. Review the four visible screens before publication. Relative times and the displayed locale may vary with the browser environment.
