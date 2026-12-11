# R37 review corrections — 2026-12-11

This checkpoint addresses PR #274's signed-abort evidence finding and the
boundaries identified by CodeQL alerts #53 and #54. It changes local execution
controls only; canonical G3 remains blocked and no hosted target was contacted.

## Verified review input

The reviewed remote source was `d75cd89cfb5798cb9e3e20d0088fe6eced81e4a2`,
whose tree matches local checkpoint `3f274d33`. The CodeQL analysis run was
`48768339499`; its `codeql-sarif` artifact was `16513932567`.

The downloaded ZIP's SHA-256 matched GitHub's artifact metadata before reading
its SARIF results:

`c4d297268823d9731638e6a7bb7769bfd7766c306ceab915199d6b59eba7c920`

The exact paths matter:

- Alert #53 follows the test fixture's predictable `/tmp` nonce directory into
  a read-only directory open used for `fsync`. The old exclusive receipt open
  was not the reported sink. No successful overwrite of an existing receipt was
  demonstrated.
- Alert #54 follows the newly generated public test certificate into the TLS
  `ca` option of the HTTP request. It does not show private file contents in an
  HTTP body or credential header. No private-data exfiltration was demonstrated.
- The signed-abort finding is functional: current G3/source verification ran
  before saving the report, so revocation could discard the signed stop reason
  and observations.

## Corrected boundaries

### Durable stop evidence

The generated report's signature and authorization identity are checked first.
It is then exclusively written and both its file and directory are fsynced.
Only afterward does the unchanged hosted verifier check current G3/source
authority and acceptance conditions. Revoked authority still produces a failing
command, while the signed failed report survives for review. A forged signature
writes nothing; a second write cannot replace existing evidence.

### Private file persistence

Nonce receipts and evidence share a private-file writer. It pins the existing
directory using directory-only, no-follow and nonblocking flags before creating
anything; checks owner, permissions and directory identity; exclusively creates
the file; checks regular-file identity and a single link before and after the
write; and fsyncs the pinned file and directory. The writer rejects path/directory
replacement rather than flushing a newly substituted path.

Synthetic authorizations now receive real, distinct `mkdtemp` nonce directories
with private permissions and test teardown. They no longer name a predictable
shared temporary path. Real runners still require the independently approved
persistent nonce and evidence directories. Filesystems/platforms without the
required POSIX directory/no-follow/nonblocking flags or directory fsync fail
closed; this checkpoint does not claim a Windows runtime implementation.

### TLS trust separate from HTTP data

The low-level local-test boundary accepts only a numeric port and an explicit
Node TLS `SecureContext`. It rejects raw CA bytes and arbitrary request options,
including custom request functions, hostname overrides and disabled verification.
The production path supplies no overrides and retains its fixed HTTPS request
implementation, default root CA set, certificate/hostname verification, TLS 1.2
minimum, pinned remote address and redirect rejection.

This is a trust-configuration boundary, not encoding or hiding file bytes from
the scanner. No alert suppression, dismissal, scanner exclusion or gate override
was added. Fresh official CodeQL results remain required before claiming alert
closure.

## Local verification

Node 24.21.0 and pnpm 10.32.1 were used.

Four focused failures were reproduced before the correction: a directory swap
was accepted; two source/authority stop reports were not saved; and the raw CA
option was accepted by the local-test seam. After the correction, the focused
tests passed and the complete R37 suite passed **78 of 78 tests**, with zero
failed, skipped, cancelled or pending cases.

Coverage includes signature rejection before writes, immutable output,
file/directory fsync, retained signed observations after the real current-G3
verifier rejects acceptance, hostile request options rejected before connection,
wrong-host/untrusted-CA rejection, and the complete 28-probe protocol across a
real disposable local HTTPS server. These are local controls, not hosted
acceptance evidence.

Strict ESLint and `git diff --check` passed. The final handoff records formatting,
normal commit-hook and committed-tree secret-scan results and the exact source
SHA. Workflow and shared CI inventory changes remain with the root coordinator.

## Scope

Owned files are `execution.cjs`, `execution.test.cjs`, `transport.cjs`,
`transport.test.cjs`, `fixtures.test-support.cjs` and this note. There are no
dependency, workflow, migration, application, provider, financial-policy or
canonical gate-record changes.

The existing fault-control, hosted telemetry and independent Railway/Vercel
deployment-provenance limitations remain in force. The OCI/static-deployment
gap is not closed by these controls. Actual hosted acceptance is **NOT_RUN** and
production acceptance is **NOT_ESTABLISHED**.
