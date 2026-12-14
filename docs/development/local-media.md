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
environment precedence as the web dev server. Old S3 or remote URL settings in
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
| Both contain entries, including root identity markers | Configuration error; no data is moved or removed |

The same rule applies independently to restricted storage. System metadata
files such as `desktop.ini`, `Thumbs.db` and `.DS_Store` do not make a duplicate
folder a second store. A marker, unknown file or unfinished write still counts.

If both locations contain data, first identify the directory used by the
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
If an earlier attempt reserved different bytes for the same document, the
client requests one replacement for that exact pending upload. The API checks
ownership and the case state under a lock. Previously finalized documents
remain protected. Failures carry a bounded storage reason for technical review.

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
