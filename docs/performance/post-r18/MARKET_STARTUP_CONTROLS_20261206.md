# Comparable controls for the clean API startup correction

The provider market/media correction adds the missing `predev:clean` hook to
`apps/api/package.json`. It runs the same guarded Prisma preparation and
read-only API preflight as `predev` and `predev:fast`. Package versions, the
lockfile and installed dependency sources do not change.

R27 includes the complete API manifest in dependency identity, including its
scripts. The comparison therefore uses new immutable controls; it does not
ignore the changed manifest or relax comparison rules.

| Object   | Commit                                     | Parent                                     | Tree                                       |
| -------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------ |
| Baseline | `0cad30a1f6c72e4b9957eee0c1c6ed9d84ead19d` | `2e75cdc4026ff4e9188928fbfe54dbc091acd48f` | `eee7835702769e0d503ffe182cc69cd701c30d8c` |
| Repair   | `b0b44b0b4c316163f44558339de8993936ee631c` | `7d1d4b4feb6061fdf20716f413573f128cbac3f5` | `2b9b649de5d09de621517dcba416ee578627853b` |

Each object has exactly one parent and changes only `apps/api/package.json`.
All 25 registered dependency blobs match the candidate. Their digests are in
`r27-dependency-controls.json`; the API manifest SHA-256 is
`1e57dfa1b8897f2ad3cf3795e183ed1c8cf22873303d7d06ac64ec5cda98e3de`.
The control branches are `control/r27-market-startup-20261206-baseline` and
`control/r27-market-startup-20261206-repair`. The candidate includes the repair
control as an ancestor. The workflow pins the immutable baseline commit.

The baseline preserves the prior baseline runtime. The repair preserves the
actual PR base runtime. The startup hook is a development lifecycle change;
neither control includes the new city/currency/media application behavior.
R27's validator, sampling, thresholds, common harness overlay and acceptance
checks remain unchanged. The shared fixture setup selects SY/Aleppo through
the existing onboarding LOCATION API before fixture approval, and bids in
the currency recorded in each request response. Older K02 runtimes omit that
field and retain their documented SAR default. The pre-K02 runtime keeps its
original integer payload without a currency field; that path does not use
the SAR fallback.
No new-schema-only SQL is applied to an old runtime. Both controls and the
candidate receive this same fixture setup; measured routes, data volumes,
query budgets and comparison thresholds are unchanged. Earlier control
records and measurements remain historical evidence rather than measurements
of this correction.
