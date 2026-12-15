# Legacy disk media recovery and isolated tests

For current customer, professional and admin applications, follow [B2 and online ClamAV](backblaze-b2.md). Native development now requires B2. Keep any existing disk stores intact until their contents have been reconciled. The rules below describe historic disk profiles and test fixtures only.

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
