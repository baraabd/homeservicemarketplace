# S1 — Preserve actionable media outage diagnostics

## Observed problem

The supplied WORKING_HOURS screenshot shows the application acknowledging saved hours. The repeating `SyncroRedux`, `classifier.js`, `content.js` and browser-extension RPC-port messages are not emitted by this repository (`rg` inspection). The screenshot alone does not identify which installed extension owns them. A clean browser profile is required to separate that extension failure from application failures; suppressing console errors is not a repair.

The portfolio screenshot contains an actual application failure: `POST /v1/media/presigned-url` returns HTTP 503. The controller used to discard the storage exception's classification and return the same generic response for wrong roots, denied writes and unavailable dependencies. That made the user's next step indistinguishable and prevented technical monitoring from classifying the incident.

## Change

Presigning portfolio and avatar media now preserves a bounded `error.details.reason`: `MEDIA_STORAGE_MISCONFIGURED`, `MEDIA_STORAGE_ACCESS_DENIED` or `MEDIA_STORAGE_UNAVAILABLE`. It records the existing sanitized storage event without credentials, signed URLs, raw object keys or filesystem paths. Namespace separation, write-once storage and root-identity checks remain enforced.

The accepted source already provisions local storage markers using portable directory renames and retains a sole legacy API-local root. It deliberately refuses two different default roots. This sprint does not guess which existing store contains the owner's authoritative data and does not erase root markers or make a private bucket public.

## Verification

Node 24.21.0 / pnpm 10.32.1; 47 focused API tests pass, including real HTTP signed uploads against a disposable filesystem, wrong namespace at presign, denied/full/unavailable filesystem errors, retry after repair, replay protection, root preservation and concurrent portable marker creation.

### Joined-browser readiness correction

The current-head R35 run `48942223767` passed all 6 API and 36 browser cases but failed its unchanged zero-fault gate: WebKit reported a native access-control error for `AUTH_SESSION` during an active seeker journey. A local production-bundle reproduction using real HTTP and correctly scoped CORS responses reproduced the same error and Axios stack offsets (`55:21012`, `55:18745`, `57:585`) when navigation was immediately followed by reload: 2 and 4 errors in two 10-iteration runs. Bare Axios alone did not reproduce it. Waiting for the actual bookings UI before reload produced zero browser errors in the 10-iteration comparison. These isolated HTTP fixture responses are diagnostic evidence, not the full real-API R35 certification, and do not establish the exact timing of the hosted failure.

The joined journey now proves that the newly created booking card is visible before requesting its persistence reload. The existing post-reload assertion, subsequent booking/conversation checks and complete zero-fault collector remain intact. E2E typechecking and all 206 R35 evidence-control tests pass; the updated source still requires current-head GitHub R35 certification.

## Owner-environment diagnosis

The exact Windows filesystem or S3 configuration cause is not derivable from a 503 screenshot and has not been claimed as reproduced on the owner's computer. The API's new safe reason and the existing read-only storage doctor identify the next action. Run the existing doctor with the same API environment and working directory; its output contains root source, root identity and fault class, never credentials. If two roots are reported, deliberately configure the authoritative absolute `LOCAL_STORAGE_DIR` after preserving both stores. Permission, capacity and disconnected-volume failures must be repaired in the actual host environment.

S2 adds a durable, incident-backed way for the provider to continue and complete the affected step later; it does not pretend a failed photo upload succeeded.
