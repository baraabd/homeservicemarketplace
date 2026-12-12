# Immutable controls for local media startup

PR #288 routes the three native API development commands through the shared
local-disk launcher. Dependency versions, production build/start commands,
the lockfile and repository-owned security forks are unchanged. R27 hashes
complete manifest blobs, so the script-only API manifest change requires
matching immutable comparison controls.

These are successor measurement inputs, not new performance acceptance. The
dependency-control validator, its complete path inventory, measurement
commands, performance budgets and historical evidence are unchanged.

| Control  | Commit                                     | Parent                                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `362e0c76eb02fdc3a56ac91981f58c2ff1b7cd16` | `707dcb4150828830a9bb6179a5d475423f15f279` | `3ecadac1855b7fc9f389a57d75b895f727fa4cbf` |
| Repair   | `0c610edd24759754882a8a040a45ee0b68c9ac8e` | `39837e177289522f1762d51093c9360f1a4ad4c7` | `7abf3aaf110d75ecd8762278241ff18c12174aca` |

Each control changes **only** `apps/api/package.json` to the candidate's exact
blob. The baseline preserves the previously registered baseline runtime; the
repair preserves the actual branch-start `develop` runtime. Both resulting
trees must match all registered dependency digests, including unchanged vendor
sources. The API manifest SHA-256 is
`2f0aed65a96226bf5b09b030dde71f8f6409b9a85cc31b4bb36e03c73a6c82c1`.

The repair control is included as a real parent of the candidate history.
The workflow pins the exact new baseline commit; branch tips are not used as
measurement identity. The previous control record remains available in the
immutable branch-start commit.

Like the earlier native-startup controls, these historical runtime trees are
measurement inputs rather than supported native-dev checkouts: their new dev
commands refer to a launcher absent from those historical sources. R27 does
not execute these commands. It builds the API and runs its compiled entry
point, and starts installed Vite directly. The separate Windows/Linux native
development workflows verify the actual candidate launcher and disk uploads.

The initial PR-head R27 run stopped before measurement because its complete
manifest digest differed from the old controls. Fresh final-head runs must
execute all three measurement lanes and their comparison gate; the earlier
failed run is not reclassified or counted as a pass.
