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

Keep the recorded checksums of migrations that have already run. The two forward migrations add public codes and retire old credentials. Use the resulting Prisma schema for new development. Existing one-time challenges become invalid during cutover. Request a fresh code after deployment.

Confirm a restorable backup, a working delivery channel and an accessible verified operator account. Rehearse on an isolated database. Stop old writers during the schema change. Allow time for the public-code backfill. Deploy the compatible API and web images from the same commit, in that order. Check readiness and sign-in before resuming traffic. Reverting the application image alone will not restore removed columns. Restore a matching database snapshot and image pair if rollback is necessary. Never run reset or a development seed on production.

## Local verification

Use Node 24.21.0, pnpm 10.32.1, Docker and a fresh checkout. Use a separate Docker project and a disposable local database with no external providers. In PowerShell, from the repository root, create a local environment once.

```powershell
pnpm install --frozen-lockfile
node -e "const fs=require('node:fs');fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace(/^JWT_ACCESS_SECRET=.*$/m,'JWT_ACCESS_SECRET='+require('node:crypto').randomBytes(48).toString('hex')),{flag:'wx'})"
pnpm docker:up
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/database migrate:deploy
pnpm --filter @homeservicemarketplace/database build
pnpm --filter @homeservicemarketplace/database seed
pnpm dev
```

Open [the web app](http://localhost:5173), [Mailpit](http://localhost:8025) and [readiness](http://localhost:4000/health/ready). Sign in with an unused test address, complete enrollment and sign out. Repeat with the same address. Change email in profile. Confirm the old contact works until proof succeeds. Verify rejection after expiry, reuse, or attempting a different session. Exercise the lookup view as an authorized administrator with a valid and a missing public reference. Use local test adapters for WhatsApp.

Run the following checks separately. Database suites require a disposable database, Redis and the test environment used in the auth lifecycle workflow.

```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @homeservicemarketplace/web typecheck:e2e
pnpm --filter @homeservicemarketplace/web exec vitest run progressive-otp.msw admin-activity/lookup
```
