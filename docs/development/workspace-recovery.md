# Recover native API development after a checkout update

A failure in `predev` / `scripts/dev/preflight.cjs` happens **before** Nest
starts. The browser cannot connect to an API that never started. Installed
Prisma/Sharp version mismatches and an outdated generated Prisma Client are
local workspace-state problems, not evidence of a PostgreSQL connection failure.

## Normal startup after pulling a schema change

`pnpm dev`, `pnpm --filter @homeservicemarketplace/api dev`, API `dev:fast`
and API `dev:clean`
now prepare derived Prisma artifacts before their existing preflight. When the
installed dependency pins are correct but generated artifacts are stale,
missing or incomplete, preparation runs the existing guarded generator, checks
freshness, typechecks the API, then checks freshness again before startup can
continue. A current workspace is a no-op. To run just that stage:

```sh
pnpm dev:prepare
```

Preparation uses the pinned pnpm that invoked the package script, never a
shell-resolved replacement. It stops if the API port is already in use, the
generator cannot safely replace its engine, a source/output path is redirected,
dependency pins disagree, or generation/typechecking fails. It does not install
dependencies, change the lockfile or environment files, run migrations, kill
processes, or contact the database. Missing or mismatched dependencies still
require the explicit `dev:repair` procedure below.

`pnpm dev:doctor` and direct `scripts/dev/preflight.cjs` invocations remain
read-only for dependency and Prisma diagnostics. They do not automatically
regenerate the client. The separate PowerShell launcher described below keeps
its read-only preflight; run `pnpm dev:prepare` before it when necessary.

## A compiled service is missing after switching branches

If Nest reports zero TypeScript errors and Node then reports
`MODULE_NOT_FOUND` for a local service such as `./annual-sandbox.service`,
stop the watcher with Ctrl+C and restart with `pnpm dev` from the repository
root. The preflight compares runtime TypeScript sources in `apps/api/src`
with their JavaScript outputs in `apps/api/dist`. A missing output invalidates
only `apps/api/.cache/api-dev.tsbuildinfo`. The next compilation regenerates
the missing module. Complete builds keep their incremental cache.

`pnpm dev:doctor` reports the missing outputs without modifying the cache.
If the source file itself is missing, verify your checkout. To force a clean
API build and start the watcher, run
`pnpm --filter @homeservicemarketplace/api dev:clean` with the old watcher stopped.

## Recovery on Windows, macOS and Linux

Stop this repository's API and web watchers in their terminals first. On
Windows, running Node processes can keep generated Prisma engine files locked.
Do not kill unrelated Node processes.

Select the exact Node and pnpm versions declared by `.nvmrc` and `package.json`.
From the repository root, run:

```sh
pnpm dev:repair
```

The command performs these steps in order, stopping on the first failure:

1. `pnpm install --frozen-lockfile --prod=false`
2. `pnpm --filter @homeservicemarketplace/database generate`
3. `pnpm exec node scripts/dev/workspace-state.cjs`
4. `pnpm --filter @homeservicemarketplace/api typecheck`

It reuses the invoking pinned pnpm launcher, including paths containing spaces
on Windows, without constructing a shell command. It checks that the lockfile
has not changed after each successful step. Dependency and schema verification
runs in a fresh process so previous package-resolution caches cannot mask drift.
The command requires a checked-in lockfile and the declared runtime. It does
not silently upgrade dependencies or repair a manifest/lockfile disagreement.

This is an explicit, development-only operation. It installs dependencies,
regenerates Prisma code and builds the API's workspace dependencies. It does not
run migrations, reset a database, remove Docker volumes, rewrite `.env` files,
remove uploads, kill processes or start the API. Normal `dev` prepares only
derived Prisma artifacts as described above; `dev:doctor` remains read-only.
Neither installs packages to bypass a failed dependency check.
Package-manager lifecycle output remains local: do not publish raw logs that
might contain private configuration or registry credentials.

## When the first attempt fails

If installation succeeds but the same dependency mismatch remains, stop the
watchers and explicitly request a frozen reinstallation:

```sh
pnpm dev:repair --force
```

`--force` is never added automatically and does not remove `--frozen-lockfile`.
It can refetch packages and install additional optional packages. Keep optional
dependencies enabled for Sharp's platform-specific binaries. Do not delete the
lockfile, use `pnpm update`, run `prisma migrate reset`, or disable preflight as
an attempted repair.

If installation reports `ENOTFOUND`, resolve network/DNS/registry access before
retrying. A successful earlier install does not prove the current install
finished. For `EPERM`/`EBUSY` on Windows, stop the related watcher and retry; do
not start the API after a failed recovery step. For a typecheck failure, correct
the reported source error; repeated installation is not a substitute for that.

After successful recovery, start only the required local data services, then
the API. Do not run a Docker API and a native API on the same port.

```powershell
pnpm dev:repair
if ($LASTEXITCODE -ne 0) { throw "Workspace recovery failed. Do not start the API." }

pnpm docker:up
if ($LASTEXITCODE -ne 0) { throw "Local data services did not start." }

pnpm --filter @homeservicemarketplace/api dev
```

Keep existing environment files. Database provisioning and any required schema
migrations remain separate, intentional operations; recovery does not perform
them. After the API reports that it is listening, use a second terminal:

```powershell
Invoke-RestMethod -Uri "http://localhost:4000/health/ready"
```

Use the configured port when it is not `4000`. Recovery success only certifies
the dependency metadata, generated schema and API typecheck. Native-module
loading, database readiness and browser flows still require their own checks.
A separate CI workflow exercises real Sharp encoding on Windows and Linux.

## The browser receives 404 for a newly added API route

The checkout and the running API are separate states. A current Git revision
does not prove an older watcher or container loaded the new code. Likewise,
`dev:clean` recompiles source but still needs a current generated Prisma Client.
All three native API dev entry points now run the same guarded preparation.

Missing generated members such as `ProviderWorkAreaChange`, `serviceAreaRevision`
or new audit enums indicate that the generated client must be refreshed before
the new source can compile. Stop the repository's watcher, then use:

```powershell
pnpm --filter @homeservicemarketplace/database generate
if ($LASTEXITCODE -ne 0) { throw "Prisma generation failed." }

pnpm --filter @homeservicemarketplace/database migrate:deploy
if ($LASTEXITCODE -ne 0) { throw "Migration failed. Do not start the API." }

pnpm --filter @homeservicemarketplace/api dev:clean
```

`migrate:deploy` applies checked-in pending migrations to the database selected
by your local configuration. Generation alone does not update that schema.
Use the local database intended for this checkout; no reset or volume removal
is needed. If dependency checks fail, use `dev:repair` first as described above.

Once the API is listening, run this from a second terminal with the **web dev
server's environment**:

```powershell
node scripts/dev/api-runtime-doctor.cjs
```

It resolves the same Vite API origin and checks liveness, readiness and the
protected work-area, city-catalog and money-access routes. Their anonymous
response must be `401` with the authentication error contract. A route `404`
indicates that this API origin does not expose the expected route; a connection
failure means no HTTP response was received. Redirects are not followed and
response bodies are bounded. The command sends no credentials or writes and
prints only selected status fields. A reported source SHA is informational;
it does not attest that an uncommitted local tree is deployed.

Passing these checks establishes runtime readiness and route registration.
Authenticated approval, portfolio and financial-permission flows still require
their own acceptance tests. It does not certify OTP delivery.

## Compilation passes, then Redis reports `Connection is closed`

`Found 0 errors` means compilation succeeded. A later
`[Bootstrap] Fatal bootstrap error: Connection is closed` from ioredis is a
runtime connection failure. It does not by itself identify an unavailable
Redis server, incorrect authentication, TLS mismatch, or a rejected database
index. Reinstalling packages or regenerating Prisma does not repair those
connection settings.

From the repository root, run the read-only Redis diagnostic in the **same
terminal environment used to launch the API**:

```powershell
node scripts/dev/redis-doctor.cjs
```

The diagnostic reads the same API environment precedence:
process variables, `apps/api/.env.local`, `apps/api/.env`, root `.env.local`,
then root `.env`. It reports each selected Redis setting's source, the
hostname, port, database index and TLS mode. Passwords are reported only as
configured/not configured. It does not print private environment contents,
connection URLs, server error text or exception stacks. `REDIS_URL` is not an
API setting; if present, the diagnostic reports that it is unused without
printing its value.

It uses the API's installed ioredis driver, so no application build or database
connection is required. The exact selected Redis endpoint must complete its
connection and answer `PING` with `PONG` within one deadline,
bounded by the configured `REDIS_CONNECT_TIMEOUT_MS` and at most ten seconds.
The probe uses this explicit `PING` for readiness instead of ioredis's `INFO`
polling, so Redis loading responses cannot leave retry timers running and
permission errors cannot bypass the sanitized diagnostics. The client is
disconnected after either outcome. It captures the original
authentication, network or TLS error before ioredis can replace it with a
generic connection-close rejection. A rejected `SELECT` is a failure even if
the server subsequently answers `PING` on its default database.

The command does not change files or Redis data, start containers, retry
another endpoint, disable TLS verification or weaken required Redis/rate-limit
protections. Exit code 0 establishes this Redis connection check only, not API
readiness or a completed login. A healthy Docker container or a container-side
`PONG` does not prove that the Windows Node process can reach the same server.

### Check the local Compose service

For the repository's local Redis service, these commands start only Redis and
check both the container and published host port without deleting data:

```powershell
docker compose -f infra/docker/docker-compose.yml up -d redis
if ($LASTEXITCODE -ne 0) { throw "Local Redis did not start." }

docker compose -f infra/docker/docker-compose.yml ps redis
docker compose -f infra/docker/docker-compose.yml exec -T redis redis-cli ping
Test-NetConnection -ComputerName 127.0.0.1 -Port 6379
```

The repository's local Compose Redis uses plaintext port `6379`, database `0`
and no password. A native Windows API normally reaches it using `127.0.0.1`
or `localhost`; the Compose hostname `redis` is intended for containers on the
Compose network. Railway `*.railway.internal` names require the appropriate
private network and are not ordinary Windows-host connection addresses.

When this local service is the intended target, compare the effective settings
reported by the doctor with:

```dotenv
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
REDIS_PASSWORD=
REDIS_DB=0
REDIS_TLS=false
```

Correct only the setting and source identified by the diagnostic. Preserve the
other application settings and existing data. These values are for the local
Compose Redis; a hosted Redis endpoint must retain its actual authentication,
TLS and trusted certificates. A higher-priority API env file or process
variable can override a correct root `.env`. Windows PowerShell may remove an
environment variable when assigned an empty string, so this is not a reliable
way to override a nonempty password in an env file; check the reported source.

After the doctor passes, stop the related API watcher and start it again so it
loads the corrected configuration:

```powershell
pnpm --filter @homeservicemarketplace/api dev
```

Then check the API's actual configured port in another terminal, for example:

```powershell
Invoke-RestMethod -Uri "http://localhost:4010/health/ready"
```

Use `4000` or another port if that is what the API is configured to use. If the
doctor passes but bootstrap still fails, compare the API watcher's environment
and latest startup diagnostics; a check from a different terminal does not
inspect the already-running watcher's environment.

The focused regression suite is:

```sh
node --test scripts/dev/redis-doctor.test.cjs
```

It checks configuration precedence, redaction, bounded failure/cleanup and the
actual installed ioredis driver against local RESP fixtures for authentication,
database selection and connection failure. Real Redis and complete API startup
acceptance are separate checks.

## Login says that sign-in options could not be loaded

The login and registration gates request `GET /v1/auth/config` before showing
credentials. If API predev failed, Nest never started and this request cannot
succeed. A wrong API origin, CORS rejection, timeout, HTTP error or malformed
response can produce the same screen; the screenshot alone does not identify
which one occurred. An unavailable WhatsApp provider by itself is not a failed
configuration request: the API returns `whatsappAvailable: false` with a valid
policy, and the interface handles that availability separately.

After the API starts, verify both endpoints (replace `4000` with its actual
port):

```powershell
Invoke-RestMethod -Uri "http://localhost:4000/health/ready"
Invoke-RestMethod -Uri "http://localhost:4000/v1/auth/config"
```

The configuration response must have `otpChannel` (`whatsapp` or `email`) and
boolean `whatsappAvailable`. An existing admin email choice remains valid;
development preparation does not overwrite it. A missing channel setting uses
the backend's WhatsApp default. A readiness failure or missing database schema
needs its own correction; generating the client does not apply migrations.

Start the frontend in a second terminal:

```powershell
pnpm --filter @homeservicemarketplace/web dev
```

For local development, an unset or blank `VITE_API_URL` follows the API's `PORT`
(default `4000`). The shared resolver uses the same precedence as Nest:
process `PORT`, then `apps/api/.env.local`, `apps/api/.env`, root `.env.local`,
root `.env`. Only the resulting public `http://localhost:<port>` origin enters
the browser; backend credentials are never copied into browser configuration.
Root `pnpm dev` also forwards the process `PORT` through Turbo to both tasks.

An explicit `VITE_API_URL` in the web environment always takes precedence.
Check existing `apps/web/.env` / `.env.local` and process variables if it still
points at an old port; either correct it or leave it blank to use the local API
port. Restart Vite after changing this configuration. The value must be an
absolute HTTP(S) origin, for example `http://localhost:4010`, without `/v1`,
credentials, a query or a fragment. Invalid explicit values now stop Vite with
an actionable configuration error instead of failing later at the login gate.
Production builds still require an explicit `VITE_API_URL`; preview and tests
never infer it from private API files.

In the browser Network panel, the `/v1/auth/config` request must target that
origin and return JSON with HTTP 200. For a cross-origin frontend such as
`http://localhost:5173`, the backend's configured `FRONTEND_URL` / `CORS_ORIGINS`
must allow the exact frontend origin, including its port. A successful
PowerShell request alone does not prove browser CORS. The gate's retry button
fetches fresh server policy; it never substitutes an old cached setting or
pretends the service is available.

### Read-only connection check after the API starts

From the repository root, use a terminal with the **same environment as the
Vite web terminal**:

```powershell
node scripts/dev/auth-connection-doctor.cjs
```

This is a live connection check, separate from the stopped-workspace
`dev:doctor` preflight. It uses the web app's installed Vite `loadEnv` and the
shared API-origin resolver, including `.env.development.local`, dotenv
expansion and process overrides. It prints only the validated public API and
web origins, whether the API origin was explicit or inferred, and controlled
diagnostics. An explicit local API origin on a different port produces a hint;
the command does not override it or rewrite any files.

For a different browser origin or Vite `--mode`, pass the actual values:

```powershell
node scripts/dev/auth-connection-doctor.cjs --web-origin http://127.0.0.1:5173 --mode development
```

The default browser origin is `http://localhost:5173`. The check makes bounded
GET requests to `/health/ready` and `/v1/auth/config`, plus a cross-origin
OPTIONS request for the web client's `X-Client-Kind` header. It checks the exact
origin and credentials headers required by the browser, including a normal
OPTIONS 204 response. It sends no cookies, follows no redirects, limits each
request to ten seconds and reads at most 16 KiB of each JSON response. It never
prints response bodies, provider keys or exception stacks, and makes no login,
OTP, provider, database-write, migration or dependency-installation requests.

Exit code 0 means the checked readiness, public policy and applicable CORS
headers passed. A valid email policy remains email. A valid
`whatsappAvailable: false` response produces a provider warning without being
misreported as an unreachable configuration endpoint; OTP delivery is not part
of this check. Nonzero results distinguish network/timeout, HTTP status, HTML,
malformed JSON, incompatible JSON and CORS failures. A readiness 200 does not
replace the config check: readiness pings PostgreSQL, while config also reads
the application settings table.

If the API terminal alone sets `$env:PORT = "4010"`, a different terminal does
not automatically inherit it. Compare the reported origin with the API's actual
listener and the browser Network panel. Restart Vite after changing its env
configuration; this diagnostic cannot inspect an already-running browser's
cached configuration or prove a completed login.

## Regression coverage

```sh
node --test scripts/dev/repair.test.cjs scripts/dev/prepare-workspace.test.cjs scripts/dev/workspace-state.test.cjs scripts/dev/api-endpoint.test.cjs scripts/dev/preflight.test.cjs
```

The recovery tests use a fake package-manager process to reproduce the four
reported failures without network or database access. They exercise the real
recovery CLI and workspace-state verifier, including exit-code propagation,
lockfile preservation, missing outputs, Windows launcher arguments, runtime
rejection, controlled diagnostics and preservation of private fixture files.
These fixture tests do not claim that a real package installation or API boot
has completed. `.github/workflows/dev-workspace-recovery.yml` separately runs
frozen installation, generation, API typechecking and native Sharp encoding
against actual dependencies on hosted Windows and Linux runners.
It also makes only the ignored generated schema stale, then runs real
`pnpm dev:prepare` and a second no-op preparation. API-origin tests cover file
precedence, explicit overrides, malformed origins, production build guards and
private-env isolation. Browser startup regressions use the real Vite
configuration and a labeled HTTP policy fixture; real backend and provider
acceptance remain separate evidence.

## Reference behavior

- [pnpm 10 installation options](https://pnpm.io/10.x/cli/install)
- [Prisma Client generation](https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/generating-prisma-client)
- [Sharp installation and optional dependencies](https://sharp.pixelplumbing.com/install/)

## Windows: `EPERM ... rename query_engine-windows.dll.node.tmp<N>`

### What it means

`prisma generate` writes the JavaScript client (`index.js`, `index.d.ts`,
`schema.prisma`, `package.json`) first. It then copies the query engine to
`query_engine-windows.dll.node.tmp<N>` and renames that over the engine.
Windows refuses the rename while any process has the engine **loaded**, so
generation fails after the JavaScript client was already rewritten. The
number in the temporary name is not the PID of the holder.

Reproduced on the affected machine (2026-10-13):

- The API dev server's `node --enable-source-maps apps\api\dist\main` child
  had `packages\database\generated\prisma\query_engine-windows.dll.node`
  loaded while generation ran.
- With a loaded engine, opening it for write fails with `EBUSY`, and renaming
  over it fails with `EPERM`.
- Once the holder exits, the same rename succeeds.

A permission problem looks different: `EACCES` or `EPERM` on the open itself.
A security scanner can also hold the file briefly.

Before this fix, dev preflight only checked those four JavaScript files and
their versions. It therefore passed with an engine older than the client.

### What the tooling does now

The `generate` script (`packages/database/scripts/generate-client.cjs`) is
the only generation path: automatic dev preparation, `dev:repair`, CI and the
API image all use it.
Each run:

1. Takes a per-checkout lock. A concurrent run waits up to 2 minutes, then
   stops; a lock left by a process that no longer exists is reclaimed.
2. Removes the previous completion record before anything is written.
3. Refuses before generating if the engine is loaded, and names the
   processes that have it loaded (a read-only module listing).
4. Runs the pinned Prisma CLI without a shell and propagates its exit code.
   It refuses to run Prisma when `@prisma/client` is not installed for the
   schema, because Prisma would otherwise npm-install packages into a
   directory it chooses.
5. Checks the native engine. It must be byte-identical to the installed
   `@prisma/engines` copy, and it must load in a separate short-lived process
   and report the commit the client expects. That process exits first.
6. Only then writes `generated/prisma/.hsm-generation.json`, which records
   the schema, versions, platform, architecture and engine hashes.

Dev preflight and `dev:doctor` stay read-only. They require that record to
match the schema, the installed version, this platform and the engine bytes
on disk, so a failed or interrupted generation is never accepted.

### Release a loaded engine and recover

Read-only: list the processes that have this checkout's engine loaded.

```powershell
$engine = (Resolve-Path 'packages\database\generated\prisma\query_engine-windows.dll.node').Path
Get-Process | ForEach-Object { $p = $_; try { if ($p.Modules.FileName -contains $engine) { '{0} {1}' -f $p.Id, $p.ProcessName } } catch {} }
```

1. Stop each of them where it runs: Ctrl+C in the API dev terminal, close
   Prisma Studio, and finish or stop test runs that use this checkout.
2. Do not end every `node.exe`, close handles by force, turn off security
   software or run the project as administrator.
3. A process that appears in no listing is not proof that nothing holds the
   file, for example an elevated process or a scanner. Wait and retry.

Then generate and start, stopping at the first failure:

```powershell
pnpm --filter @homeservicemarketplace/database generate
if ($LASTEXITCODE -ne 0) { return }
powershell -ExecutionPolicy Bypass -File scripts\dev\start-api.ps1
```

## Start the API with one command (PowerShell 5.1 and 7)

`scripts/dev/start-api.ps1` runs these stages and stops at the first
non-zero exit code. It checks `$LASTEXITCODE` itself, because
`$ErrorActionPreference` does not see native exit codes.

1. The read-only preflight: runtime, port and a complete generated client.
2. The database build.
3. The contracts build.
4. The API typecheck (`-SkipTypecheck` to omit it).
5. `scripts/dev/run-api.cjs`, which starts Nest watch mode.

`run-api.cjs` reports two separate milestones, each printed only when true:

- `MILESTONE listening`: the port accepts connections.
- `MILESTONE ready`: `GET /health/ready` returned 200, with its
  dependencies listed.

Neither milestone means the browser journeys work; those are a separate
test.
