# Verify the complete protected-branch policy

Status: **source regression fixed; applying protection to main remains BLOCKED**.
Mode A: governance correctness. No application/UI/schema/provider change.
Base: `83989c484dae4c53b0fce96735bb29738559b3d9`.

## Reproduced defect

The previous `protectionProblems()` accepted only three check names and did not
bind any check to its publishing GitHub App. A captured policy with ten missing
required checks, or with an unrelated publisher, could therefore pass the local
validator even though it did not match the owner's saved 13-check develop policy.

Two regression tests failed on the original code. The validator now requires all
13 saved check names, with 12 bound to GitHub Actions (app 15368) and the separate
CodeQL result bound to GitHub Advanced Security (app 57789). Missing/duplicate
bindings, unbound publishers, inconsistent legacy contexts, unknown approval
counts and malformed bypass allowances fail closed. Existing strict freshness,
PR, stale-review, administrator, conversation, force-push and deletion requirements
are preserved. The owner's zero-human-approval policy is unchanged.

## Live verification

The same governance module now has a read-only collector. It reads the exact
`main` or `develop` branch, the full administrative protection response twice,
then the branch again. It requires the caller's independent expected source SHA,
all effective publisher bindings, administrator enforcement and unchanged policy.
The capture must be at most five minutes old; unknown, failed or changing reads
cannot pass. All requests are bounded GETs to the fixed repository on GitHub;
redirects and responses over 1 MiB are rejected. Credentials are not persisted.

Run with a suitably scoped read credential supplied through the approved secret
environment, never as a command argument or committed file:

```text
node .github/scripts/production-governance.mjs protection-live main <expected-full-SHA> <new-receipt.json>
```

`GITHUB_TOKEN` must be allowed to read administrative branch protection. The
collector never creates a rule or changes GitHub permissions. A 403 is an access
limitation, not proof of an absent or effective rule. The current connector's
administrative limitation is not worked around or represented by invented JSON.

The receipt is published atomically without overwriting existing evidence. Two
concurrent writers cannot produce a partial/mixed receipt. Historical offline
`protection <file>` validation explicitly reports that live application and
freshness have not been verified. This is a point-in-time readback, not a
guarantee that an administrator cannot subsequently alter the settings.

## Verification actually executed

- Node 24.21.0 / pnpm 10.32.1; frozen offline install and normal preparation hooks.
- Original implementation: 10 tests passed and the two new regression cases failed.
- Repaired focused suites: **25 passed, zero failed/skipped/cancelled/todo**.
- All existing governance suites: **647 passed, zero failed/skipped/cancelled/todo**.
- New tests exercise missing/incorrect publishers, duplicate contexts, partial
  policy, changed source/rules, stale/future capture, 403, redirects, oversized
  bodies and real concurrent filesystem publication. Network tests use transport
  doubles and do not claim that a real GitHub rule was created.

Formatting, lint, final remote CI and publication identities belong to the PR's
exact-head verification. No application integration, browser or hosted provider
test is needed to validate this read-only governance change; those release gates
remain independently mandatory.

The first remote run exposed an integration gap in the existing environment
inventory: its required-check list covered Actions jobs but omitted the separate
CodeQL security result. The inventory now explicitly records that external check
and its official publisher; its unchanged superset assertion is satisfied without
dropping CodeQL. Nine inventory tests pass, including wrong/missing external
publishers. The source extractor also retains complete matrix image expressions
instead of truncating them at whitespace; resolved runtime image IDs still need
separate runtime proof. The first failed remote run is preserved in PR #266.

## Actual main state and remaining task

The independent GitHub branch API read on 2026-12-11 at approximately 08:34 UTC
still reports `main` at `3a73ff52b7d19a67c6c30279ea31038c186abb27` with
`protected: false`, enforcement `off`, and no required checks. The prior owner UI
save is waiting at GitHub's Confirm access step. A prepared form is not an applied
rule. This source PR must not close that operational task.

After the owner completes the existing GitHub authentication handoff, save the
reviewed main rule and read the saved configuration plus effective branch state
again. Use this collector when administrative reads are available; otherwise
retain the separately observed UI and branch API evidence without claiming an
automated full-policy PASS. Do not bypass branch protection to merge any PR.

Rollback is a normal reviewed revert of this source-only validator correction.
It does not undo or disable any GitHub protection setting.
