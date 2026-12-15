# Local portfolio media: upload and read recovery

## What the regression fixes

Browser `PUT /v1/media/uploads/portfolio-staging/...` failures and repeated
`GET /v1/me/provider/portfolio/:id/media` failures need separate diagnosis.
The GET route exists and deliberately checks ownership and the live media
record before opening any bytes. A real missing object must still return 404.

The regression tests reproduce these application defects:

- Local write/marker/permission failures escaped as HTTP 500. Reads under a
  non-directory root could instead be reported as a missing image (404).
- An unset storage directory resolved against the process working directory.
  Starting from the repository root and from `apps/api` selected different
  locations while the database continued to refer to the same image keys.
- Configured relative paths were not made absolute; a trailing separator
  could also break the containment check for an otherwise valid object key.
- Provisioning the local root identity required hard links. Some Windows,
  synced or mounted development volumes support file writes and directory
  renames but reject hard links.
- The web upload helper discarded the HTTP error code. A storage outage was
  presented as a connection problem, and unavailable previews rendered blank
  placeholders and were requested again after every remount.
- The onboarding footer could report a saved draft while independent photo
  bytes were still uploading or had failed. Its status now includes that work,
  and narrow thumbnails keep the failure label clear of the cover caption.

These are reproducible defects, not a claim that the browser log identifies
the exact filesystem errno on a particular developer's computer. The API
`storage.fault` event and the doctor output distinguish that remaining detail.

## Storage root selection

Explicit `LOCAL_STORAGE_DIR` and `RESTRICTED_STORAGE_DIR` remain authoritative.
Use absolute paths. Relative values keep their existing meaning relative to
the process working directory; the doctor flags them with
`configuredRelative: true`.

With no explicit directory, a recognized Homeservice monorepo uses one stable
default across repository/API/worker launches:

1. A sole existing `<repo>/.media-uploads` is used.
2. A sole existing `<repo>/apps/api/.media-uploads` is preserved in place.
3. If neither exists, new writes use `<repo>/.media-uploads`.
4. If both are empty directories, new writes use `<repo>/.media-uploads`.
5. If only one contains entries, that existing store is retained. Any entry,
   including a root marker or unfinished write, counts as existing storage.
6. The single-root doctor and hosted runtimes report
   `ambiguous-default-roots` when both contain entries. Native development
   resolves eligible public images and private verification documents by
   checking each key in both stores of its own namespace. Direct local
   development can also resolve verification keys with loopback database
   and API settings. Keep both directories intact. See
   [local image storage](local-media.md) for details.

The restricted `.restricted-uploads` namespace follows the same selection
rules independently. It never falls back to public media. Only these two
historical locations in the current checkout are considered. No files are
copied, moved, merged or erased during resolution. Outside a recognized
workspace, the existing working-directory default remains available.

Native development commands explicitly select the local driver and a local
API upload origin. See [local image storage](local-media.md) for normal startup,
project folder locations, and the production/CDN transition.

A local root already carrying `.hsm-storage-root.json` retains that exact
marker and identity. New roots atomically publish a fully written,
non-empty `.hsm-storage-root/` directory, which avoids requiring hard links
or crash-prone lock files. Concurrent creators agree on one root ID. A
namespace mismatch, corrupt marker or conflicting identities is refused.
The S3 marker format and bucket configuration are unchanged.

## Apply the code update on a Windows checkout

Stop the API and web watchers, pull the merged `develop` revision without
discarding local changes, then run from the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @homeservicemarketplace/database generate
pnpm --filter @homeservicemarketplace/api build
pnpm exec dotenv --no-expand -e apps/api/.env.local -e apps/api/.env -e .env.local -e .env -- node scripts/production/storage/storage-doctor.cjs
```

The repository's pinned Node and pnpm versions are required. No new database
migration is introduced by this repair. The doctor reads the same four env
files in API precedence order and honors existing process environment values.
It prints no secrets, signed URLs, image keys or absolute filesystem paths.
It is read-only and does not create root markers or change permissions.

This uses the existing doctor entry point directly. The root package manifest
remains byte-identical to the registered dependency controls used by the
repository's performance acceptance gate.

Read the `public` namespace result when investigating portfolio photos:

| Result                                 | Meaning and action                                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `marker: verified`                     | The configured root identity and namespace match. This does not certify that every database image still exists on disk.                                                                          |
| `rootSource: legacy-workspace-default` | The existing `apps/api` root was retained; no files were moved.                                                                                                                                  |
| `reason: ambiguous-default-roots`      | Preserve both stores. For local IDs, [check the API revision and recovery conditions](local-media.md). Confirm the intended root before configuring a single store.                              |
| `reason: not-a-directory`              | The configured/default path is a regular file or otherwise is not a storage directory. Correct the path without deleting user data.                                                              |
| `reason: unavailable-default-root`     | An existing default symlink/junction no longer resolves. Reconnect or correct that location; do not silently replace it with an empty store.                                                     |
| `outcome: denied`                      | Check the account running Node, directory permissions, read-only mounts and controlled-folder protection. Repeated browser retries cannot grant filesystem permission.                           |
| `marker: mismatch`                     | The root belongs to another namespace or its marker is corrupt/conflicting. Restore the correct configuration or marker from a verified backup. Do not remove the marker to bypass the boundary. |
| `marker: absent`                       | No identity marker exists yet. This is expected for a fresh root before its first successful upload; also verify that an old installation is pointed at its existing storage.                    |
| `configuredRelative: true`             | Replace the configured value with its intended absolute path. Relative configuration is still dependent on the launch directory.                                                                 |

An unused restricted namespace can remain `absent`; it does not explain a
portfolio upload failure. Exit code 3 means at least one namespace is not
verified, rather than proving every namespace is broken.

Restart the API and web app, reload the gallery, and upload one image. A
successful upload is a completed PUT followed by a successful portfolio
attachment. Existing missing images retain an explicit unavailable state
and an accessible reload control. Only 404 metadata is held briefly to stop
remount request storms; private image bytes are not retained in query cache.

## Files actually missing from disk

Database rows are not image backups. If a valid root has no bytes for an old
image, restore its corresponding object from a backup or remove that item
and upload the original image again. Changing an authorization predicate,
marking an item approved, suppressing the 404, or recreating a directory does
not restore those bytes. The repair preserves the old row and its ownership
so that recovery remains possible.

## Rollback

Preserve all media directories and identity markers. Pin the intended absolute
roots before changing the API/worker version; reverting code must not change
which files those processes address. Older releases do not recognize the new
portable marker directory. If this release has provisioned a new root, prefer
a forward fix or a separately reviewed marker-compatibility procedure before
downgrading. Never delete an identity marker to make a rollback appear healthy.

## Verification

`storage-root` and `storage-doctor` tests cover stable defaults, existing-root
compatibility, ambiguous roots, portable concurrent marker creation, corrupt
markers and read-only diagnosis. `local-media-storage-faults.e2e.spec.ts`
drives the actual HTTP body parser and local adapter through successful PUT,
write-once replay, storage faults and recovery. These suites are also included
in the existing native development recovery CI matrix on Linux and Windows.

`provider-portfolio-local-storage.integration.spec.ts` uses a disposable real
Postgres database, actual PNG files, real reservation/finalization and owner
reads to prove two consecutive uploads, missing-file recovery, privacy and
cross-owner denial. Authentication/CSRF are explicit test doubles; this suite
does not claim to verify an external OTP provider. Frontend tests cover the
storage/network error distinction, timeout/cancellation, missing previews,
explicit retry, session cleanup and the onboarding save state.
