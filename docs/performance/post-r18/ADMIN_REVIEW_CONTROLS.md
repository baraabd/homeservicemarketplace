# Admin request lookup performance controls

The review desk adds MSW and the Vitest V8 coverage provider for the lookup tests.
Both control commits change only the web package manifest and pnpm lockfile.
They preserve the historical application code, workloads, comparison rules and budgets.

| Runtime  | Parent                                   | Dependency-only commit                   | Tree                                     |
| -------- | ---------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| baseline | e3b0012bf355a23cd12c0e1ed6ea8e98b97ad5b8 | 32e0e2e25a21f6487d987838217c089265498f9f | 3712ac67255282a7767807ce8fa6a3f7b382b87b |
| repair   | 6714a95a23e75503d6d1d0e4aa9e806435ba4af1 | 7624bce9251758b0ffae898cd319508c65e55d1b | 3971c0c58c10bcf360c12569501129c8401311e6 |

The historical control is retained on the perf/r27-admin-review-366-baseline branch.
The repair control descends from the actual develop base and is a parent of the candidate.
The existing R27 validator checks their Git objects and the full dependency inventory before measurement.
