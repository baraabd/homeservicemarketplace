# Local image storage during development

Native development saves uploaded images on this computer inside the project.
It does not require an S3 account, MinIO, or a CDN. The existing reservation,
signed upload, and finalization endpoints are used by request images, provider
portfolio images, and avatars.

## Start after pulling the change

Stop the existing API watcher with Ctrl+C, pull `develop`, then use the pinned
Node and pnpm versions from the repository:

```powershell
git pull --ff-only origin develop
pnpm install --frozen-lockfile
pnpm --filter @homeservicemarketplace/api dev
```

In a second terminal:

```powershell
pnpm --filter @homeservicemarketplace/web dev
```

`pnpm dev` also uses the same API launcher. API `dev`, `dev:fast`, and
`dev:clean` explicitly set `STORAGE_DRIVER=local` and set `PUBLIC_API_URL` to
`http://localhost:<PORT>` for the API process. The port follows the same API
environment precedence as the web dev server. The launcher enables
`NATIVE_LOCAL_MEDIA` for public images and private verification documents. Old S3 or remote URL settings in
an env file cannot redirect this native development upload to a cloud service.
The launcher does not edit env files, databases, or saved images.

The Windows `scripts/dev/start-api.ps1` readiness launcher uses this same local
media profile through `scripts/dev/run-api.cjs`.

## Where images are saved

For a new checkout, the folder is:

```text
<project>/.media-uploads/
```

For example, a Windows checkout can use:

```text
C:/Projects/Homeservicesmarketplace/.media-uploads/
```

The API creates the directory on the first upload. Within it, server-generated
keys group request images, avatars, and portfolio staging images. Successful
`PUT /v1/media/uploads/...` writes the actual image bytes; local GET routes
serve those files. Refreshing or restarting the API does not delete them.

Identity documents use the separate `.restricted-uploads/` directory and
continue to require the existing authenticated review routes. They are never
exposed by the public image endpoint. Both upload directories are gitignored;
the code is committed to GitHub, while uploaded user files remain local.

The Compose app profile uses two persistent volumes. The API stores public
uploads in `media_data` and private identity evidence in `restricted_data`.
Both are writable by the non-root API user. Native Windows development ignores
a copied Compose value of `/var/lib/hsm/media` or `/var/lib/hsm/restricted`
only when that Windows directory does not exist.

## Existing images and explicit directories

An existing explicit `LOCAL_STORAGE_DIR` or `RESTRICTED_STORAGE_DIR` is
preserved. Use an absolute path for an explicit directory so API and worker
launch locations cannot change its meaning. Without an explicit path:

| Existing directories                                  | Selected directory                               |
| ----------------------------------------------------- | ------------------------------------------------ |
| Neither historical location exists                    | `<project>/.media-uploads`                       |
| Only the old `apps/api/.media-uploads` exists         | The old directory, with all existing images      |
| Both exist and both are empty                         | `<project>/.media-uploads`                       |
| Both exist, but only one has entries                  | The directory containing those entries           |
| Both contain entries, including root identity markers | Native public media uses the per-key rules below |

Only native API development with the local driver, `NODE_ENV=development` and
`APP_ENV=dev` enables per-key recovery across two populated public folders.
New uploads use the project folder. Existing avatar, portfolio and request
files stay in their original folder. For each key the adapter checks both
locations and their namespace markers. It refuses to use a key found in both
folders, cross a junction, or use a store marked for restricted documents.
A conflict on one file does not prevent independent uploads. No files are
moved or merged.

Identity uploads use the same local-only rule within their own two locations,
`<project>/.restricted-uploads` and `<project>/apps/api/.restricted-uploads`.
When both contain data, each must carry a valid restricted marker or a legacy
`verification/` directory. A new verification file goes to the project root.
The API checks both locations on reads, retries and erasure. Duplicate keys,
links in the object path or conflicting markers block the operation. Existing
files stay in place. No identity bytes enter a public directory.

Direct API starts without the launcher also recover private verification keys
when `NATIVE_LOCAL_MEDIA` is absent, the driver is local, the environment is
`development` / `dev`, PostgreSQL is on loopback and `PUBLIC_API_URL` is
empty or a loopback HTTP(S) origin. An explicit `false` on direct startup
keeps the single-root rule. A configured private directory still takes
precedence. This inference never enables public media or other private keys.

The single-root doctor and hosted runtimes still reject ambiguous roots.
Regular `desktop.ini`, `Thumbs.db`, `.DS_Store`
and `.gitkeep` files alone do not make a second store. Valid legacy JSON
markers with a UTF-8 byte order mark remain readable.

If an explicit location is needed, first identify the directory used by the
current database's image records. Set its absolute path in
`apps/api/.env.local`, for example:

```dotenv
LOCAL_STORAGE_DIR=C:/Projects/Homeservicesmarketplace/.media-uploads
```

Restart the API after changing the value. Do not delete the other directory or
the `.hsm-storage-root` identity markers to suppress a conflict. The application
does not guess between two populated stores. Disk permission errors, a full
disk, or unavailable configured volumes still need to be corrected locally.

## Identity upload retries

On Windows and volumes without hard links, the API publishes the complete private file
inside an atomically renamed directory. Keep the whole directory when backing
up a local environment. Existing flat files remain readable. Transient Windows
sharing errors during publication receive up to three short retries.

The API retires expired preparations when a provider starts another upload.
Selecting a different file type after a cancelled or invalid transfer also
renews an empty preparation so the scanner sees the correct extension.
If an earlier attempt reserved different bytes for the same document, the
client requests one replacement for that exact pending upload. The API checks
ownership and the case state under a lock. Previously finalized documents
remain protected. Failures carry a bounded storage reason for technical review.

In both the basics and verification screens the provider can retry a failed
transfer with the same file while the screen remains open. Once attached, a
document waiting for its security check stays in the document list. Reopening
either screen reads the same case. Only the scanner can decide the outcome.

## Local identity checks

Start Docker Desktop and run `pnpm docker:up`. For a local PostgreSQL database,
disk storage and the sample scanner defaults, the native API watcher starts
the isolated `hsm-review` ClamAV service on `127.0.0.1:3310`. It waits for the
container health check before enabling the five-second sweep in the API child.
The first launch may take several minutes. No media folder is mounted into
ClamAV. The updater runs inside the container.

```powershell
pnpm --filter @homeservicemarketplace/api dev:clean
```

The watcher preserves explicit scanner settings in the shell and custom
scanner configurations. To skip auto-start, put `HSM_LOCAL_REVIEW=off` in
`apps/api/.env.local`. This does not disable a separately configured scanner.
The native API rejects the deterministic test driver. Remote databases,
remote Docker engines, non-local storage and production or staging runtimes
are outside this local launcher.

If the watcher reports that identity review is paused, uploads remain
locked. Check Docker Desktop, available memory and port 3310. Stop the
current API with Ctrl+C and run the strict launcher below from the repository
root. It requires the scanner to be ready before starting the API and reads
the normal API environment files without editing them.

```powershell
node scripts/dev/review-runtime.cjs
```

Look for `evidence.scan.worker.started` and `evidence.scan.swept` in API logs.
Existing finalized pending files enter the next batch automatically. Failed
attempts retry after five minutes. Restore missing or changed private files
from the intended storage root before requesting replacements. A successful
scan only opens the protected review path for authorized staff. Identity and
work approval still follow their own checks.

To stop just the isolated scanner after stopping the API, run:

```powershell
docker compose -p hsm-review -f infra/docker/docker-compose.review.yml stop clamav
```

If an identity PUT still reports `ambiguous-default-roots` after an update,
keep both private folders intact. Stop the old API and web watchers, update
the checkout, run `pnpm install --frozen-lockfile`, and start the review
launcher above or `pnpm --filter @homeservicemarketplace/api dev:clean`.
From the same checkout in another terminal, run:

```powershell
node scripts/dev/api-runtime-doctor.cjs --expect-local
pnpm --filter @homeservicemarketplace/web dev
```

The optional check compares Git HEAD with the commit recorded when the native
watcher started. It cannot verify uncommitted changes or the built files.
Reload the page and retry the original file. A successful upload should be
listed once, including while its security scan is pending.

For a persistent HTTP 503 check the API's `storage.fault` event. Use its
`kind` and `outcome` to distinguish a permission problem, a conflicting
location and a temporary outage. Keep private documents and file paths out
of support reports.

## Verification

The project-folder HTTP regression is:

```powershell
pnpm --filter @homeservicemarketplace/api test --runInBand --runTestsByPath test/e2e/project-local-media.e2e.spec.ts
```

It uploads a real decodable PNG using the API, compares the stored file with
the original bytes inside a temporary project directory, finalizes the asset,
retrieves the same bytes over HTTP, recreates the API with a different working
directory, and reads/uploads again without losing the root identity. It also
checks legacy-image preservation and the restricted-media boundary. Its
authentication and reservation ledger are isolated fixtures; real PostgreSQL
integration suites cover database claims and provider portfolio uploads.

## Production and CDN later

`start` and `start:prod`, production storage scripts, and S3 integration tests
do not use the native development launcher. Production retains its explicit
durable S3-compatible storage configuration and media access controls. Moving
existing images into that storage and configuring CDN delivery is a separate
release step; changing the driver alone does not migrate local files.

Git pushes and merges run CI. Vercel releases require an explicit manual
workflow dispatch; native Vercel Git deployment is disabled in the repository.
See [deployment policy](../deployment/VERCEL_CD.md) for the future release
procedure and the separate Railway Git integration setting.
