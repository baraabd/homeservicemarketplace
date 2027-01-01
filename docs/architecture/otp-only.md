# OTP sign-in and profile verification

## Audit summary

| Area                  | Finding and change                                                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prisma and operations | The user carried a credential hash and rotation date. The new migration drops both, retires link-based challenges, and preserves users, references, roles and audit history. Development seeds, operator grants and review tooling no longer create credentials for sign-in.                |
| IAM and contracts     | Removed password, recovery, reset and email-link services, DTOs, endpoints and their tests. Login and signup start a challenge. A valid proof is required before issuing a session. An unknown identifier can finish registration with profile details and consent after proving ownership. |
| Profile               | General profile writes cannot set the verified email. An authenticated challenge binds the user, active session and normalized pending destination. The current verified contact stays intact until confirmation succeeds.                                                                  |
| Web and mobile        | Removed credential fields, recovery links, routes and link callbacks. The email form starts with one identifier. WhatsApp uses a single international number. The verification and admin lookup views handle duplicate submits, pending, failure and retry.                                 |
| Messaging and errors  | Mail uses the BAmrak mark, RTL layout, dark mode and a text alternative. The WhatsApp adapter uses its configured provider. HTTP failures suppress exception strings and sensitive request data. Diagnostic tooling, fixtures and Postman examples follow the proof flow.                   |
| Public references     | Database triggers claim a prefix, a UTC year and six random characters. Unique B-tree indexes and bounded retries guard collisions. Public references do not grant access. Relations still use internal keys.                                                                               |

## Authentication boundary

Use `POST /v1/auth/login` or `POST /v1/auth/register`, then `POST /v1/auth/verify-otp`. Use `POST /v1/auth/resend-otp` to replace a proof. Six digits expire in five minutes. A challenge permits five attempts and three resends. Per-IP and normalized-identifier budgets limit issuance. Argon2id binds the verifier to the challenge and a server secret. Delivery uses encrypted, short-lived payloads. Treat the challenge handle as sensitive and keep it out of URLs and logs.

Authenticated profile changes use `POST /v1/auth/email/challenge` and `POST /v1/auth/email/verify`. A contact proof cannot mint a login session. Business accounts control WhatsApp profile artwork and template approvals outside the repository. Use a publicly reachable HTTPS origin for the mail mark. No live send is required for automated tests.

## Rollout

Keep the recorded checksums of migrations that have already run. Apply pending migrations in order. The public-code migration is shared with the admin review release. The OTP migration retires old credentials. Use the resulting Prisma schema for new development. Existing one-time challenges become invalid during cutover. Request a fresh code after deployment.

Confirm a restorable backup, a working delivery channel and an accessible verified operator account. Rehearse on an isolated database. Stop old writers during the schema change. Allow time for the public-code backfill. Deploy the compatible API and web images from the same commit, in that order. Check readiness and sign-in before resuming traffic. Reverting the application image alone will not restore removed columns. Restore a matching database snapshot and image pair if rollback is necessary. Never run reset or a development seed on production.

## Local verification

Use Node 24.21.0, pnpm 10.32.1, Docker and a fresh checkout. Use a disposable local database with no external providers. The Compose file uses fixed container names and ports. Check for an existing local stack before starting. Keep existing volumes intact. Use a fresh PowerShell session without production variables. From the repository root, create a local environment once. The normal `pnpm dev` launcher expects a private B2 bucket. For an isolated OTP check, start the built API in test mode with local storage and Mailpit. Keep this instance on a trusted local machine. This procedure does not exercise external file storage or scanning.

```powershell
$env:CHECKPOINT_DISABLE = '1'
pnpm install --frozen-lockfile
node -e "const fs=require('node:fs');fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace(/^JWT_ACCESS_SECRET=.*$/m,'JWT_ACCESS_SECRET='+require('node:crypto').randomBytes(48).toString('hex')),{flag:'wx'})"
docker compose -f infra/docker/docker-compose.yml up -d --wait
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database migrate:deploy
pnpm --filter @homeservicemarketplace/database build
pnpm --filter @homeservicemarketplace/database seed
pnpm --filter @homeservicemarketplace/api build
$env:NODE_ENV = 'test'
$env:APP_ENV = 'test'
$env:STORAGE_DRIVER = 'local'
node --env-file=.env apps/api/dist/main.js
```

Leave this terminal open. From the same checkout in a second PowerShell window, run the web app with its local API origin.

```powershell
$env:VITE_API_URL = 'http://localhost:4000'
pnpm --filter @homeservicemarketplace/web dev
```

Open [the web app](http://localhost:5173), [Mailpit](http://localhost:8025) and [readiness](http://localhost:4000/health/ready). Select **Use email** if the default is WhatsApp. Sign in with an unused test address, complete enrollment and sign out. Repeat with the same address. Change email in profile. Confirm the old contact works until proof succeeds. Verify rejection after expiry, reuse, or attempting a different session. Exercise the lookup view as an authorized administrator with a valid and a missing public reference. Use local test adapters for WhatsApp.

Run the following checks separately. Database suites require a disposable database, Redis and the test environment used in the auth lifecycle workflow.

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @homeservicemarketplace/web typecheck:e2e
pnpm --filter @homeservicemarketplace/web exec vitest run progressive-otp.msw admin-activity/lookup
```

### Isolated WhatsApp and profile tests on Windows

Stop the development servers, leave the local Docker services running and use a separate PowerShell window in this checkout. Only create the test database once. If it already exists, confirm that it belongs to this disposable test setup. The browser test captures WhatsApp in process and the email checks use a synthetic mailbox. No provider credentials are needed. The tests can change data and settings in the test database.

```powershell
docker compose -f infra/docker/docker-compose.yml exec -T postgres createdb -U postgres hsm_whatsapp_browser_ci
$env:DATABASE_URL = node -p "require('node:util').parseEnv(require('node:fs').readFileSync('.env.example','utf8')).DATABASE_URL.replace(/homeservicemarketplace$/, 'hsm_whatsapp_browser_ci')"
if ($env:DATABASE_URL -notmatch '@localhost:5432/hsm_whatsapp_browser_ci$') { throw 'Check the local test database' }
$env:CHECKPOINT_DISABLE = '1'
pnpm --filter @homeservicemarketplace/database migrate:deploy
node packages/database/dist/seed.js --access-only
pnpm --filter @homeservicemarketplace/web exec playwright install chromium
$env:RUN_DB_INTEGRATION = '1'
$env:RUN_REDIS_INTEGRATION = '1'
$env:RUN_WHATSAPP_BROWSER = '1'
$env:WHATSAPP_BROWSER_SCOPE = 'isolated-test'
pnpm --filter @homeservicemarketplace/api exec jest --runInBand test/integration/passwordless-whatsapp-browser.integration.spec.ts test/integration/passwordless-whatsapp-login.integration.spec.ts test/integration/otp-profile-binding.integration.spec.ts test/integration/entity-code.integration.spec.ts
```

Close this PowerShell window when done to clear its test settings. Keep the application database and the acceptance database separate.
