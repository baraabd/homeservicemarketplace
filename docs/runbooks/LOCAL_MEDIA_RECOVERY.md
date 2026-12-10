# Local media upload and portfolio recovery

## Behavior after the December 2026 repair

Local storage now resolves its default directory from the workspace root, independently
of whether the server starts from the repository root or `apps/api`. This applies
to both public media and restricted evidence, so the API and background workers
use the same decision.

- A configured `LOCAL_STORAGE_DIR` or `RESTRICTED_STORAGE_DIR` remains authoritative.
  Use absolute paths when several processes start from different directories.
- The normal defaults are `.media-uploads` and `.restricted-uploads` at the
  workspace root. Outside a recognized workspace, explicit absolute paths are
  recommended; otherwise the fallback remains relative to the process directory.
- If a single historic store exists under `apps/api`, the resolver
  retains it. It does not move or copy any files.
- If both historic directories exist and identify different physical directories,
  the resolver refuses to choose, even when either is empty. Select
  the intended directory explicitly after checking the existing files. The API
  never searches for each missing key in another root or certifies deletion from
  a different store.
- Root mismatches, permissions and disk failures produce a dependency error. The
  API log contains a sanitized fault class, without a path, signing
  token or object key. Interrupted writes remove only the incomplete file owned
  by that upload, so retrying does not fail because of a partial object.
- The owner gallery retains unavailable photos so the owner can manage them.
  Its response reports `media.available: false`; the UI shows an unavailable
  state and does not repeatedly request a known unreadable image. Ownership,
  moderation and live-media checks still apply to every image read.

## Read-only diagnosis on Windows

Run from the repository root, with the API built and the same environment files
used by the running API:

```powershell
node node_modules/dotenv-cli/cli.js --no-expand -e apps/api/.env.local -e apps/api/.env -e .env.local -e .env -- node scripts/production/storage/storage-doctor.cjs
```

The report contains only namespace, root source, root identity and fault class.
`reason: "ambiguous-default-roots"` means both supported historic directories
exist and identify different stores. `not-a-directory` and
`unavailable-default-root` identify invalid or disconnected roots. A
`rootSource: "cwd-default"` means the process is outside a recognized workspace;
configure explicit absolute directories for processes with different launch paths.
An `absent` marker by itself
does not prove an upload is missing; a fresh installation has no marker before its
first upload. Compare `rootId` across API and worker processes.

Inspect the two supported local locations without deleting or moving anything:

```powershell
Get-Item .media-uploads, apps/api/.media-uploads -ErrorAction SilentlyContinue |
  Select-Object FullName, LastWriteTime
```

If the intended existing folder is known, set its **absolute** path in the
highest-priority API environment file and restart the API. Example only:

```dotenv
LOCAL_STORAGE_DIR=C:/path/to/Homeservicesmarketplace/apps/api/.media-uploads
RESTRICTED_STORAGE_DIR=C:/path/to/Homeservicesmarketplace/apps/api/.restricted-uploads
```

Keep the two namespaces separate. Do not remove a root marker, create an empty
replacement root over an existing store, run a destructive seed, change a bucket
to public, or weaken image validation to repair missing photos. If the original
bytes are genuinely gone, restore the selected store from its backup or have the
owner remove and re-upload that photo.

## Verification and limits

Regression coverage uses the real Nest/Express body-parser boundary and local
filesystem, including a concurrent six-PNG signed upload batch, replay protection,
partial-write recovery, configured trailing separators, consistent startup roots,
ambiguous-root refusal, safe storage errors, owner gallery availability and preview
recovery. HTTP media tests substitute authentication and reservation persistence;
they do not establish that a particular Windows installation has working disk
permissions or that a historical missing image can be restored.

The user's screenshot does not include the API filesystem error. The repair
therefore does not assert that a specific local `500` was caused by a particular
errno. Use the redacted `storage.fault` event if a storage failure remains after
updating the code and selecting the intended root.
