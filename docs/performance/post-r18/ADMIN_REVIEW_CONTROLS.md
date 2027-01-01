# Admin request lookup performance controls

The review desk adds MSW and the Vitest V8 coverage provider for the lookup tests.
Both control commits change only the web package manifest and pnpm lockfile.
They preserve the historical application code, workloads, comparison rules and budgets.

| Runtime  | Parent                                   | Dependency-only commit                   | Tree                                     |
| -------- | ---------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| baseline | e3b0012bf355a23cd12c0e1ed6ea8e98b97ad5b8 | 32e0e2e25a21f6487d987838217c089265498f9f | 3712ac67255282a7767807ce8fa6a3f7b382b87b |
| repair   | f7a91a305512d7931c3958eeb4072a2fe6510ebf | a6e8d787318ad70f71d7dbc7fcf49777003be548 | 6c6b077839878df9ac81b198aebefefb97327efe |

The historical control is retained on the perf/r27-admin-review-366-baseline branch.
The repair control descends from the actual develop base and is a parent of the candidate.
The existing R27 validator checks their Git objects and the full dependency inventory before measurement.
